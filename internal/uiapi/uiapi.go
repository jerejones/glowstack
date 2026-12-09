// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Package uiapi serves the web UI and its API.
//
// The page is the front end in ui/, built into static/app and embedded in
// the binary. It is mounted at /. Every path that is not a file, nor under
// /api/ or /json, gets index.html, with two tags rewritten for that path:
//
//   - <base href> becomes the relative path back to the mount ("./" at
//     /, "../../" at /look/12/more);
//   - <meta name="glowstack-api"> becomes the relative path from the mount
//     to the API ("api/ui/v1/").
//
// The client resolves every URL against those, so the page works at /,
// at a deep path and behind a proxy under any prefix. When the front end
// has not been built, the mount answers with how to build it.
//
// The API is under /api/ui/v1/:
//
//	POST /api/ui/v1/sessions   SessionRequest → SessionReply: a screen's session
//	GET /api/ui/v1/ws?session=S  the screen's socket: state as text, frames
//	                           as binary (see socket.go and docs/architecture.md,
//	                           "The socket")
//	POST /api/ui/v1/do/check   CheckRequest → CheckReply: the command gate
//	                           alone, changing nothing (check.go)
//	POST /api/ui/v1/do/{command}  CommandRequest and the command's fields →
//	                           CommandReply: a change (commands.go)
//	GET /api/ui/v1/server      ServerInfo: version, boot, generation, practice, start time
//	GET /api/ui/v1/site?gen=N  Site: places, zones, strips with their ladders,
//	                           columns, controllers, travels, patterns, palettes,
//	                           cameras and what /scene serves
//	GET /api/ui/v1/geometry?gen=N  every light's position, strip and flags,
//	                           binary (see geometry.go)
//	GET /api/ui/v1/scene?gen=N     the scene model (.glb), or the plan drawing
//	                           (SVG) on a site with none; &plan=I for another plan
//	GET /api/ui/v1/looks/{id}/thumb.png     a look's moving thumbnail (see thumbs.go)
//	GET /api/ui/v1/patterns/{id}/thumb.png  a raw pattern's, at its defaults
//
// The site's endpoints describe one config generation. With ?gen=N they
// answer 409 (code "gen_changed") once the config has been reloaded past
// N, so a client never mixes two generations; without it they describe
// the current one. Each reply has an ETag from its content, and
// If-None-Match is compared weakly. A reload changes the scene's URL and
// the geometry's generation field even when neither changed: the client
// keeps the site document's scene.version and geometry_version, which
// name their content, and skips fetching what it already holds.
//
// Every type on the wire is in types.go; tsgen writes them out for the
// front end as ui/src/api/types.gen.ts.
package uiapi

import (
	"cmp"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io/fs"
	"log/slog"
	"maps"
	"net/http"
	"path"
	"regexp"
	"runtime/debug"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/calibrate"
	"github.com/jerejones/glowstack/internal/clock"
	"github.com/jerejones/glowstack/internal/httpserver"
	"github.com/jerejones/glowstack/internal/journal"
	"github.com/jerejones/glowstack/internal/output"
	"github.com/jerejones/glowstack/internal/uiapi/claim"
	uidesc "github.com/jerejones/glowstack/internal/uiapi/describe"
	"github.com/jerejones/glowstack/internal/uiapi/health"
	"github.com/jerejones/glowstack/internal/uiapi/hub"
	"github.com/jerejones/glowstack/internal/uiapi/power"
)

const (
	// PagePath is where the page is mounted.
	PagePath = "/"
	// APIPath is the root of the UI API.
	APIPath = "/api/ui/v1/"
	// apiFromPage is APIPath relative to PagePath, for the meta tag.
	apiFromPage = "api/ui/v1/"
)

// Options configure the mount.
type Options struct {
	// Practice reports that nothing is sent to any controller
	// (--output=none).
	Practice bool
	// Files, if set, replaces the embedded build (tests). It holds
	// index.html and assets/ at its root.
	Files fs.FS
	// NoSampling, when set and true, stops the asks for a sample of what
	// is sent (a test server's seam, cmd/glowstack with --loopback: FX3a
	// review 2, M4). Nothing sent changes; Health and the strip cards
	// then say what is lit is not measured lately.
	NoSampling *atomic.Bool
}

// Mount returns the httpserver.Mount for the page and the API.
func Mount(opts Options) httpserver.Mount {
	return func(a *app.App, s *httpserver.Server) error {
		files := opts.Files
		if files == nil {
			files = builtFiles()
		}
		u := &ui{
			app:      a,
			files:    files,
			practice: opts.Practice,
			boot:     newBoot(),
			started:  time.Now().UTC(),
			version:  buildVersion(),
			log:      cmp.Or(a.Log, slog.Default()),
			sessions: newSessions(time.Now),
		}
		u.commandTable = maps.Clone(commandTable)
		u.idWait = commandMaxAge // a command older can't be done: past it a waiter can't learn more by waiting
		u.timers = clock.TimersOf(a.Clock)
		u.feed = newFeed(a)
		u.cal = calibrate.For(a)
		u.memory = sessionMemory{t: u.sessions, waits: &u.hooks.idWaits}
		u.clock = serverClock{start: time.Now(), skew: new(atomic.Int64), frozen: new(atomic.Int64)}
		// A sample also measures what each look did to each light, which
		// house reads (E3c.3).
		u.power = power.NewSampler(a, func() { u.hub.Mark(topicPower, topicHouse) })
		u.power.Measures = &u.measured
		u.power.Paused = opts.NoSampling
		u.health = health.NewModel(a)
		u.health.SetNewest(func() *claim.Snap { return u.measured.Latest(a.Current().Gen) })
		// Each controller's last good figures are kept when a round of checks ends, too (T-power).
		if rw, ok := a.Sink().(output.RoundWatcher); ok {
			rw.OnRound(u.health.RoundDone)
		}
		a.WatchPlaces(u.watchPlaces)
		a.WatchShows(u.watchShows)
		a.WatchLibrary(u.watchLibrary)
		// The UI's own kept files, read under the data gate, as every read
		// of one is (the build's decision 25); before the hub, which builds
		// the library and schedule topics at once. A reload reads the
		// descriptions and the schedule again (startSchedule).
		func() {
			h, unlock := a.LockData()
			defer unlock()
			u.lib.load(h)
			u.described.Load(h)
			u.loadSchedule(h, false)
		}()
		a.OnReloadHeld(u.described.Load)
		a.OnReloadHeld(u.lib.load)
		u.hub = hub.New[*session](u.buildTopic, func() uint64 { return a.Current().Gen }, u.sessions.source, power.RereadEvery)
		u.hub.Timers = u.timers
		u.hub.Reread = u.power.Request
		u.hub.EverySecond = func() {
			u.health.Sample()
			// Sampling stopped or started again: the power topic's measured says so, and a claim open on a screen is
			// asked for again (FX3a review 2, M4).
			if u.health.SamplingChanged() {
				u.hub.Mark(topicPower)
			}
		}
		u.power.Request()
		u.cal.OnChange(func() { u.hub.Mark(topicCalibration) })
		// Each change of the session a screen sees is listed at its marking
		// point, with who made it (a system source where no screen did: the
		// lease, a reload) and what it touched (WP17 review 3, N1), so
		// another screen's pad ends when the light is stopped under it.
		u.cal.OnWrite(u.calWrote)
		s.Go(u.cal.Run)
		u.startSchedule()
		s.Go(u.schedRun)
		// What presence lists: the history's recent sources, then each
		// change as it is recorded.
		for _, e := range a.Journal.After(a.Clock.Now().Add(-presenceFor)) {
			u.others.note(e)
		}
		a.Journal.OnRecord(u.others.note)
		u.tries = newTryFeeds(u)
		u.hub.SetPrivate(func(s *session) any { return u.mine(s) }, u.sessions.withSockets)
		// And each write is listed there for the screens, with who made it
		// and what it touched (decision 34): a screen tells its own write
		// from another hand's by the source, never by the value.
		u.marks.listed = func(by journal.By, things []string) {
			u.hub.Touch(Touch{By: u.sessions.source(by), Things: things, Seq: u.sessions.doingSeq(by)})
		}
		// Every change to the house, by anyone, marks the undo steps it
		// touches, at the one point it passes with the lock held (marks.go).
		a.Stack.Watch = u.watchStack
		// Any change to the house stack, a fade ending included, changes a
		// try-on's version (tryVersion): its screen is sent the new one.
		a.Stack.OnChange(func() { u.hub.MarkAllMine() })
		a.WatchDimmers(u.watchDimmer)
		u.sessions.onDrop, u.sessions.onBack = u.marks.retire, u.marks.back
		u.hub.Listen(a)
		a.OnReload(u.pruneTryOns)
		u.register(s)
		s.Go(u.hub.Run)
		s.Go(func(ctx context.Context) error {
			<-ctx.Done()
			u.tries.stopAll()
			return nil
		})
		if mountHook != nil {
			mountHook(a, u)
		}
		return nil
	}
}

// mountHook, when set (tests), is told of every mount.
var mountHook func(*app.App, *ui)

type ui struct {
	app *app.App
	// commandTable is the commands this ui runs (commandTable, the
	// package's, copied: a test may replace one on its own ui).
	commandTable map[string]command
	hooks        hooks
	// idWait bounds how long a sending of an id waits for another of it
	// being done (takeID); a test shortens it.
	idWait time.Duration
	// timers are the app clock's: the system's, but for tests.
	timers   clock.Timers
	files    fs.FS
	practice bool
	// zoneMemo is the zones' claims (house.zones) last worked out, and what they were worked out from: every
	// reader of the same measurement (the house topic, the light path) shares one (FX1c, review 2, R2-S1).
	zoneMemo zoneMemo
	boot     string
	started  time.Time
	version  string
	gens     genCache
	log      *slog.Logger
	sessions *sessions
	hub      *hub.Hub[*session]
	clock    serverClock
	feed     *feed
	// commands is the command lock: one non-private command at a time,
	// taken after the command's session's lock (session.cmd); a private
	// command does not take it (commands.go, E-private). memory keeps what
	// each id answered.
	commands sync.Mutex
	memory   commandMemory
	power    *power.Sampler // what the power limit lets through (E3b)
	health   *health.Model  // the health topic's readings and the marks (E5)
	cal      *calibrate.Manager
	others   others // who else changed something lately (presence)
	// tries draws the try-ons that are watched (tryfeed.go).
	tries *tryFeeds
	// priv is the private builders' engine (E-private).
	priv privEngines
	// lib is what the app keeps about its library (library.go).
	lib     library
	marks   marks         // the undo steps' marks (marks.go)
	stepIDs atomic.Uint64 // the last undo step id given (decision 19)
	// described are the looks' descriptions saved here (looks.describe).
	described uidesc.Store
	// measured is what each look did to each light in the last samples.
	measured claim.Store
	// sched is the schedule and its runner (schedule.go).
	sched schedState
}

func (u *ui) register(s *httpserver.Server) {
	// Without a method: ServeMux refuses "GET /" beside a pattern such as
	// "/api/ui/v1/", neither being the more specific. page checks it.
	s.HandleFunc(PagePath, u.page)
	get := func(path string, h http.HandlerFunc) {
		s.HandleFunc("GET "+APIPath+path, h)
		s.HandleFunc(APIPath+path, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Allow", "GET, HEAD")
			writeError(w, http.StatusMethodNotAllowed, ErrorDetail{Code: "method_not_allowed", Text: r.Method + " is not allowed on " + r.URL.Path + "; use GET."})
		})
	}
	get("server", u.server)
	get("ws", u.socket)
	s.HandleFunc("POST "+APIPath+"sessions", u.sessionsHandler)
	s.HandleFunc("POST "+APIPath+"do/check", u.checkHandler)
	s.HandleFunc("POST "+APIPath+"do/{command}", u.doHandler)
	get("site", u.siteDoc)
	get("geometry", u.geometry)
	get("scene", u.scene)
	get("looks/{id}/thumb.png", u.lookThumb)
	get("patterns/{id}/thumb.png", u.patternThumb)
	get("why", u.why)
	get("travels/path", u.travelPath)
	get("views/{view}", u.viewsPath)
	get("schedule/night", u.scheduleNight)
	s.HandleFunc("POST "+APIPath+"schedule/check", u.scheduleCheck)
	get("lights/{pixel}", u.lights)
	s.HandleFunc(APIPath, func(w http.ResponseWriter, r *http.Request) {
		writeError(w, http.StatusNotFound, ErrorDetail{Code: "not_found", Text: "There is no " + r.Method + " " + r.URL.Path + " in the UI API."})
	})
}

func (u *ui) server(w http.ResponseWriter, r *http.Request) {
	_ = httpserver.WriteJSON(w, http.StatusOK, u.serverInfo())
}

// contentTypes names the types of the build's files that the mime package
// may not know: a container image has no /etc/mime.types, and sniffing
// would call the manifest text/plain.
var contentTypes = map[string]string{
	".webmanifest": "application/manifest+json",
	".woff2":       "font/woff2",
}

// notPage reports whether p belongs to an API, so that a path no handler
// took is a plain 404 and never the page: /api/, and WLED's /json, which a
// client pointed at the wrong port asks for.
func notPage(p string) bool {
	return p == "/api" || strings.HasPrefix(p, "/api/") || p == "/json" || strings.HasPrefix(p, "/json/")
}

// page serves a file of the build, or index.html for any other path.
func (u *ui) page(w http.ResponseWriter, r *http.Request) {
	if notPage(r.URL.Path) {
		http.NotFound(w, r)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
		return
	}
	rel := strings.TrimPrefix(r.URL.Path, PagePath)
	if rel != "" && rel != "index.html" && !strings.HasSuffix(rel, "/") {
		if st, err := fs.Stat(u.files, rel); err == nil && st.Mode().IsRegular() {
			if strings.HasPrefix(rel, "assets/") {
				// Vite puts a content hash in every asset's name.
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			}
			if ct, ok := contentTypes[path.Ext(rel)]; ok {
				w.Header().Set("Content-Type", ct)
			}
			http.ServeFileFS(w, r, u.files, rel)
			return
		}
		// A missing script or stylesheet must not come back as a page.
		if strings.HasPrefix(rel, "assets/") {
			http.NotFound(w, r)
			return
		}
	}
	index, err := fs.ReadFile(u.files, "index.html")
	if errors.Is(err, fs.ErrNotExist) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = w.Write([]byte(notBuilt))
		return
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	// The browser resolves <base> against the URL as written, so count the
	// directories in the escaped path: /a%2Fb is one level, not two.
	out, err := rewrite(index, baseFor(strings.TrimPrefix(r.URL.EscapedPath(), PagePath)), apiFromPage)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	_, _ = w.Write(out)
}

// baseFor is the relative path from the page at PagePath+rel back to the
// mount: one "../" per directory below it. rel is the escaped path.
func baseFor(rel string) string {
	depth := strings.Count(rel, "/")
	if depth == 0 {
		return "./"
	}
	return strings.Repeat("../", depth)
}

var (
	baseTag = regexp.MustCompile(`<base href="[^"]*">`)
	apiTag  = regexp.MustCompile(`<meta name="glowstack-api" content="[^"]*">`)
)

// rewrite sets the page's <base href> and API meta tag. Both must be in
// index.html exactly once, as ui/index.html writes them.
func rewrite(index []byte, base, api string) ([]byte, error) {
	if len(baseTag.FindAllIndex(index, 2)) != 1 || len(apiTag.FindAllIndex(index, 2)) != 1 {
		return nil, errors.New(`uiapi: index.html needs exactly one <base href="…"> and one <meta name="glowstack-api" content="…">`)
	}
	out := baseTag.ReplaceAllLiteral(index, []byte(`<base href="`+base+`">`))
	return apiTag.ReplaceAllLiteral(out, []byte(`<meta name="glowstack-api" content="`+api+`">`)), nil
}

const notBuilt = `<!doctype html>
<html lang="en"><meta charset="utf-8"><title>Glowstack: page not built</title>
<h1>The page has not been built</h1>
<p>This binary was built before the front end. From the repository, run:</p>
<pre>npm --prefix ui ci
npm --prefix ui run build
go build ./cmd/glowstack</pre>
<p>Or run <code>scripts/dev.sh</code>, which does it for you.</p>
</html>
`

func writeError(w http.ResponseWriter, status int, e ErrorDetail) {
	_ = httpserver.WriteJSON(w, status, ErrorReply{Error: e})
}

// newBoot is a random id for this start of the server.
func newBoot() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// buildVersion names the build from the module and VCS information Go
// records in the binary.
func buildVersion() string {
	info, ok := debug.ReadBuildInfo()
	if !ok {
		return "dev"
	}
	if v := info.Main.Version; v != "" && v != "(devel)" {
		return v
	}
	var rev string
	var dirty bool
	for _, s := range info.Settings {
		switch s.Key {
		case "vcs.revision":
			rev = s.Value
		case "vcs.modified":
			dirty = s.Value == "true"
		}
	}
	if rev == "" {
		return "dev"
	}
	if len(rev) > 12 {
		rev = rev[:12]
	}
	if dirty {
		rev += "-dirty"
	}
	return rev
}

// calWrote lists a change of the calibration session for the screens, at
// its marking point (calibrate.Manager.OnWrite): who made it and what it
// touched.
func (u *ui) calWrote(w calibrate.Write) {
	u.hub.Touch(Touch{By: u.sessions.source(w.By), Things: w.Things, Seq: w.Seq})
}
