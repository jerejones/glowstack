// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package httpapi

import (
	"embed"
	"errors"
	"io/fs"
	"net/http"
	"path"
	"regexp"
	"strings"
)

// The web UI: the front end in ui/, built into static/app and embedded in
// the binary, mounted at /. Every path that is not a file, nor under /api/
// or /json, gets index.html with two tags rewritten for that path:
//
//   - <base href> becomes the relative path back to the mount ("./" at
//     /, "../../" at /look/12/more);
//   - <meta name="glowstack-api"> becomes the relative path from the mount
//     to the API ("api/v1/").
//
// The client resolves every URL against those, so the page works at /, at
// a deep path and behind a proxy under any prefix. When the front end has
// not been built, / says how to build it.

// static holds static/README.md (committed) and static/app, the front end
// as `npm --prefix ui run build` wrote it (not committed).
//
//go:embed all:static
var static embed.FS

// apiFromPage is Prefix relative to the page's mount, for the meta tag.
const apiFromPage = "api/v1/"

// builtFiles is the build, rooted where index.html is.
func builtFiles() fs.FS {
	app, err := fs.Sub(static, "static/app")
	if err != nil {
		panic(err) // fs.Sub fails only on an invalid path
	}
	return app
}

// contentTypes names the types of the build's files that the mime package
// may not know: a container image has no /etc/mime.types.
var contentTypes = map[string]string{
	".webmanifest": "application/manifest+json",
	".woff2":       "font/woff2",
}

// page serves a file of the build, or index.html for any other path.
func page(files fs.FS) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		// An API path no handler took is a plain 404, never the page: /api/,
		// and WLED's /json, which a client on the wrong port asks for.
		if p == "/api" || strings.HasPrefix(p, "/api/") || p == "/json" || strings.HasPrefix(p, "/json/") {
			http.NotFound(w, r)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
			return
		}
		rel := strings.TrimPrefix(p, "/")
		if rel != "" && rel != "index.html" && !strings.HasSuffix(rel, "/") {
			if st, err := fs.Stat(files, rel); err == nil && st.Mode().IsRegular() {
				if strings.HasPrefix(rel, "assets/") {
					// Vite puts a content hash in every asset's name.
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
				}
				if ct, ok := contentTypes[path.Ext(rel)]; ok {
					w.Header().Set("Content-Type", ct)
				}
				http.ServeFileFS(w, r, files, rel)
				return
			}
			// A missing script or stylesheet must not come back as a page.
			if strings.HasPrefix(rel, "assets/") {
				http.NotFound(w, r)
				return
			}
		}
		index, err := fs.ReadFile(files, "index.html")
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
		// The browser resolves <base> against the URL as written, so count
		// the directories in the escaped path: /a%2Fb is one level, not two.
		out, err := rewrite(index, baseFor(strings.TrimPrefix(r.URL.EscapedPath(), "/")), apiFromPage)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = w.Write(out)
	}
}

// baseFor is the relative path from the page at /rel back to the mount:
// one "../" per directory below it. rel is the escaped path.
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
		return nil, errors.New(`httpapi: index.html needs exactly one <base href="…"> and one <meta name="glowstack-api" content="…">`)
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
