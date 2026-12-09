// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/jerejones/glowstack/internal/app"
	"github.com/jerejones/glowstack/internal/httpserver"
)

// built is a stand-in for the front end's build output.
var built = fstest.MapFS{
	"index.html": {Data: []byte(`<!doctype html><html><head><base href="./">` +
		`<meta name="glowstack-api" content="api/ui/v1/">` +
		`<script type="module" src="./assets/index-abc.js"></script></head><body></body></html>`)},
	"assets/index-abc.js":   {Data: []byte(`console.log("hi")`)},
	"favicon.svg":           {Data: []byte(`<svg xmlns="http://www.w3.org/2000/svg"/>`)},
	"manifest.webmanifest":  {Data: []byte(`{"name":"Glowstack"}`)},
	"assets/font-abc.woff2": {Data: []byte("wOF2")},
}

func newApp(t *testing.T) *app.App {
	t.Helper()
	data := t.TempDir()
	b, err := os.ReadFile("../../examples/fictional/data/anchors.yaml")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(data, "anchors.yaml"), b, 0o644); err != nil {
		t.Fatal(err)
	}
	a, err := app.New(app.Options{ConfigDir: "../../examples/fictional/config", DataDir: data, Log: slog.New(slog.DiscardHandler)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	return a
}

func serve(t *testing.T, a *app.App, opts Options) *httptest.Server {
	t.Helper()
	s := httpserver.New("", Mount(opts))
	if err := s.Mount(a); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(s.Handler())
	t.Cleanup(srv.Close)
	return srv
}

// noRedirect is a client that reports redirects instead of following them.
var noRedirect = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func get(t *testing.T, u string) (*http.Response, string) {
	t.Helper()
	res, err := noRedirect.Get(u)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	return res, string(body)
}

var (
	baseRE = regexp.MustCompile(`<base href="([^"]*)">`)
	apiRE  = regexp.MustCompile(`<meta name="glowstack-api" content="([^"]*)">`)
)

func tags(t *testing.T, body string) (base, api string) {
	t.Helper()
	b, m := baseRE.FindAllStringSubmatch(body, -1), apiRE.FindAllStringSubmatch(body, -1)
	if len(b) != 1 || len(m) != 1 {
		t.Fatalf("want one <base> and one API meta, got %d and %d in %s", len(b), len(m), body)
	}
	return b[0][1], m[0][1]
}

func TestPagePaths(t *testing.T) {
	t.Parallel()
	srv := serve(t, newApp(t), Options{Files: built})
	for _, c := range []struct{ path, base string }{
		{"/", "./"},
		{"/index.html", "./"},
		{"/looks", "./"},
		{"/looks?for=porch", "./"},
		{"/place/porch", "../"},
		{"/look/12/more", "../../"},
		{"/look/12/", "../../"},
		{"/workshop/views/wiring", "../../"},
		// An encoded slash is part of one segment, as the browser sees it.
		{"/a%2Fb", "./"},
		{"/place/a%2Fb", "../"},
		{"/place/a%2Fb/more", "../../"},
	} {
		res, body := get(t, srv.URL+c.path)
		if res.StatusCode != 200 {
			t.Errorf("%s: status %d", c.path, res.StatusCode)
			continue
		}
		if ct := res.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/html") {
			t.Errorf("%s: Content-Type %q", c.path, ct)
		}
		if cc := res.Header.Get("Cache-Control"); cc != "no-cache" {
			t.Errorf("%s: Cache-Control %q", c.path, cc)
		}
		base, api := tags(t, body)
		if base != c.base || api != "api/ui/v1/" {
			t.Errorf("%s: base %q api %q, want %q and api/ui/v1/", c.path, base, api, c.base)
		}
		// Resolved the way a browser does, both land where they should.
		page, _ := url.Parse(srv.URL + c.path)
		mount := page.ResolveReference(&url.URL{Path: base})
		if mount.Path != "/" {
			t.Errorf("%s: base resolves to %s", c.path, mount.Path)
		}
		if p := mount.ResolveReference(&url.URL{Path: api}).Path; p != "/api/ui/v1/" {
			t.Errorf("%s: API resolves to %s", c.path, p)
		}
	}
}

func TestPageFiles(t *testing.T) {
	t.Parallel()
	srv := serve(t, newApp(t), Options{Files: built})

	res, body := get(t, srv.URL+"/assets/index-abc.js")
	if res.StatusCode != 200 || body != `console.log("hi")` {
		t.Errorf("asset: %d %q", res.StatusCode, body)
	}
	if cc := res.Header.Get("Cache-Control"); !strings.Contains(cc, "immutable") {
		t.Errorf("asset Cache-Control %q", cc)
	}
	if ct := res.Header.Get("Content-Type"); !strings.Contains(ct, "javascript") {
		t.Errorf("asset Content-Type %q", ct)
	}

	if res, _ := get(t, srv.URL+"/favicon.svg"); res.StatusCode != 200 || res.Header.Get("Cache-Control") != "" {
		t.Errorf("favicon: %d, Cache-Control %q", res.StatusCode, res.Header.Get("Cache-Control"))
	}

	for p, want := range map[string]string{"/manifest.webmanifest": "application/manifest+json", "/assets/font-abc.woff2": "font/woff2"} {
		if res, _ := get(t, srv.URL+p); res.StatusCode != 200 || res.Header.Get("Content-Type") != want {
			t.Errorf("%s: %d, Content-Type %q, want %q", p, res.StatusCode, res.Header.Get("Content-Type"), want)
		}
	}

	// A missing script must not come back as the page.
	if res, _ := get(t, srv.URL+"/assets/gone-123.js"); res.StatusCode != 404 {
		t.Errorf("missing asset: %d", res.StatusCode)
	}

	// Nor may a path under an API that no handler took.
	for _, p := range []string{"/api", "/api/", "/api/nope", "/json", "/json/state"} {
		if res, _ := get(t, srv.URL+p); res.StatusCode != 404 {
			t.Errorf("%s: %d, want 404", p, res.StatusCode)
		}
	}

	// The page is only read.
	res, err := http.Post(srv.URL+"/looks", "application/json", strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusMethodNotAllowed || res.Header.Get("Allow") != "GET, HEAD" {
		t.Errorf("POST /looks: %d, Allow %q", res.StatusCode, res.Header.Get("Allow"))
	}
}

func TestNotBuilt(t *testing.T) {
	t.Parallel()
	srv := serve(t, newApp(t), Options{Files: fstest.MapFS{}})
	for _, p := range []string{"/", "/look/3"} {
		res, body := get(t, srv.URL+p)
		if res.StatusCode != http.StatusServiceUnavailable || !strings.Contains(body, "npm --prefix ui run build") {
			t.Errorf("%s: %d %q", p, res.StatusCode, body)
		}
	}
}

// TestEmbedded checks the real embed: the page if the front end was built,
// how to build it if not. Either way go build worked without it.
func TestEmbedded(t *testing.T) {
	t.Parallel()
	srv := serve(t, newApp(t), Options{})
	res, body := get(t, srv.URL+"/workshop/health")
	switch res.StatusCode {
	case 200:
		tags(t, body)
	case http.StatusServiceUnavailable:
		if !strings.Contains(body, "npm --prefix ui ci") {
			t.Errorf("not built, and doesn't say how: %q", body)
		}
	default:
		t.Errorf("status %d", res.StatusCode)
	}
}

func TestServer(t *testing.T) {
	t.Parallel()
	a := newApp(t)
	srv := serve(t, a, Options{Files: built, Practice: true})
	read := func() ServerInfo {
		t.Helper()
		res, body := get(t, srv.URL+"/api/ui/v1/server")
		if res.StatusCode != 200 || res.Header.Get("Content-Type") != "application/json" {
			t.Fatalf("status %d, %s", res.StatusCode, res.Header.Get("Content-Type"))
		}
		var info ServerInfo
		if err := json.Unmarshal([]byte(body), &info); err != nil {
			t.Fatal(err)
		}
		return info
	}
	first := read()
	if !regexp.MustCompile(`^[0-9a-f]{16}$`).MatchString(first.Boot) {
		t.Errorf("boot %q", first.Boot)
	}
	if first.Version == "" || !first.Practice || first.Started.IsZero() || first.Gen != a.Current().Gen {
		t.Errorf("info %+v, gen %d", first, a.Current().Gen)
	}
	if _, err := a.Reload(); err != nil {
		t.Fatal(err)
	}
	second := read()
	if second.Gen <= first.Gen || second.Boot != first.Boot || !second.Started.Equal(first.Started) {
		t.Errorf("after a reload: %+v, before %+v", second, first)
	}

	// A new start is a new boot.
	other := serve(t, a, Options{Files: built})
	res, body := get(t, other.URL+"/api/ui/v1/server")
	var info ServerInfo
	if err := json.Unmarshal([]byte(body), &info); err != nil || res.StatusCode != 200 {
		t.Fatal(res.StatusCode, err)
	}
	if info.Boot == first.Boot || info.Practice {
		t.Errorf("second mount: %+v", info)
	}
}

func TestAPINotFound(t *testing.T) {
	t.Parallel()
	srv := serve(t, newApp(t), Options{Files: built})
	for _, p := range []string{"/api/ui/v1/", "/api/ui/v1/nothing"} {
		res, body := get(t, srv.URL+p)
		var e ErrorReply
		if err := json.Unmarshal([]byte(body), &e); err != nil {
			t.Fatalf("%s: %v in %q", p, err, body)
		}
		if res.StatusCode != 404 || e.Error.Code != "not_found" || e.Error.Text == "" {
			t.Errorf("%s: %d %+v", p, res.StatusCode, e)
		}
	}
}

// TestBehindProxy serves the app under /prefix/ through a reverse proxy
// that strips it, and follows every URL the page names the way a browser
// would: they all stay under /prefix/.
func TestBehindProxy(t *testing.T) {
	t.Parallel()
	srv := serve(t, newApp(t), Options{Files: built})
	target, _ := url.Parse(srv.URL)
	proxy := httptest.NewServer(http.StripPrefix("/prefix", httputil.NewSingleHostReverseProxy(target)))
	t.Cleanup(proxy.Close)

	for _, p := range []string{"/prefix/", "/prefix/look/12/more"} {
		res, body := get(t, proxy.URL+p)
		if res.StatusCode != 200 {
			t.Fatalf("%s: %d", p, res.StatusCode)
		}
		base, api := tags(t, body)
		page, _ := url.Parse(proxy.URL + p)
		mount := page.ResolveReference(&url.URL{Path: base})
		script := mount.ResolveReference(&url.URL{Path: "./assets/index-abc.js"})
		server := mount.ResolveReference(&url.URL{Path: api}).ResolveReference(&url.URL{Path: "server"})
		for _, u := range []*url.URL{mount, script, server} {
			if !strings.HasPrefix(u.Path, "/prefix/") {
				t.Errorf("%s: %s left the prefix", p, u.Path)
			}
			if res, _ := get(t, u.String()); res.StatusCode != 200 {
				t.Errorf("%s: %s: %d", p, u.Path, res.StatusCode)
			}
		}
	}
}

func TestServerMethod(t *testing.T) {
	t.Parallel()
	srv := serve(t, newApp(t), Options{Files: built})
	res, err := http.Post(srv.URL+"/api/ui/v1/server", "application/json", strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var e ErrorReply
	if err := json.NewDecoder(res.Body).Decode(&e); err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusMethodNotAllowed || res.Header.Get("Allow") != "GET, HEAD" || e.Error.Code != "method_not_allowed" {
		t.Errorf("POST: %d, Allow %q, %+v", res.StatusCode, res.Header.Get("Allow"), e)
	}
}

func TestBaseFor(t *testing.T) {
	t.Parallel()
	for rel, want := range map[string]string{"": "./", "looks": "./", "a/": "../", "a/b": "../", "a/b/c": "../../"} {
		if got := baseFor(rel); got != want {
			t.Errorf("baseFor(%q) = %q, want %q", rel, got, want)
		}
	}
}

func TestRewriteNeedsBothTags(t *testing.T) {
	t.Parallel()
	for _, html := range []string{
		`<base href="./">`,
		`<meta name="glowstack-api" content="x">`,
		`<base href="./"><base href="./"><meta name="glowstack-api" content="x">`,
	} {
		if _, err := rewrite([]byte(html), "./", "x"); err == nil {
			t.Errorf("%s: no error", html)
		}
	}
}
