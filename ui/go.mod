// This empty module keeps the Go tools out of ui/: `go vet ./...` and
// `go list ./...` at the repo root stop at a nested module, so they never
// walk node_modules. There is no Go code here.
module github.com/jerejones/glowstack/ui

go 1.26
