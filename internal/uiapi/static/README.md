# The built front end

`npm --prefix ui run build` writes the page into `app/` here, and `go build`
embeds this whole folder into the binary (`//go:embed all:static` in
`internal/uiapi`). `app/` is build output and is not committed. This README
is, so the embed has something to hold and `go build ./...` works before
the front end is built; the page at `/v2/` then says how to build it.
