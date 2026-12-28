# YAML parser

Vendored browser build of [`yaml`](https://github.com/eemeli/yaml), version **2.9.1**.

- Source: `https://registry.npmjs.org/yaml/-/yaml-2.9.1.tgz`
- Files: the package's `browser/` directory and `LICENSE`
- License: ISC (see `LICENSE`)

Only the browser ESM entry is imported by `web/views/lke-yaml-import.js`. No CDN or runtime
network access is used. Version upgrades must replace the whole `browser/` directory and this
note together, and be checked against the parser tests.
