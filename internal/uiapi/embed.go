// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

package uiapi

import (
	"embed"
	"io/fs"
)

// static holds static/README.md (committed) and static/app, the front end
// as `npm --prefix ui run build` wrote it (not committed). Without a build
// only the README is embedded, and the mount says how to build the page.
//
//go:embed all:static
var static embed.FS

// builtFiles is the build, rooted where index.html is.
func builtFiles() fs.FS {
	app, err := fs.Sub(static, "static/app")
	if err != nil {
		panic(err) // fs.Sub fails only on an invalid path
	}
	return app
}
