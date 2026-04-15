# openapi-mock

A tiny Node CLI that reads an OpenAPI spec and spins up a mock HTTP server with
responses generated directly from your schemas. No `prism`, no `swagger-parser`,
no `openapi-sampler` — the example generator, `$ref` resolver, and Hono route
installer are ~600 lines of plain TypeScript.

![screenshot](./assets/screenshot.png)

## Why

You're doing frontend work and the backend isn't ready yet. You have an
`openapi.yaml` already. You want a server that, for every path + method in the
spec, returns a response with the shape your frontend actually expects.
[Prism](https://stoplight.io/open-source/prism) exists, but it's a heavyweight
dep for an 80%-case job.

This tool does the 80% and nothing more: walk the spec, generate an example
from each success response schema, install it as a Hono route.

## Install & run

```bash
npm install
npm run build
node dist/main.js tests/fixtures/petstore.yaml --port 3000

# or skip the build:
npx tsx src/main.ts tests/fixtures/petstore.yaml --port 3000
```

Or with Docker:

```bash
docker build -t openapi-mock .
docker run --rm -p 3000:3000 -v $(pwd)/my-spec:/work openapi-mock /work/api.yaml --port 3000
```

## CLI

```
openapi-mock <spec.yaml> [options]

  --port N         port to listen on (default 3000)
  --host HOST      host to bind to (default 0.0.0.0)
  --realistic      use realistic defaults (emails, uuids, dates)
  --dynamic        regenerate response data on every request
  --seed N         RNG seed for realistic/dynamic modes (default 1)
  --validate       validate incoming request bodies, return 422 on mismatch
  --watch          reload spec on file change
  -h, --help       show help
```

Exit codes: `0` clean shutdown, `1` failed to load spec, `2` bad args.

## How responses are generated

For each path + method, we pick the first 2xx response (or `default`) and look
for an `application/json` content-type. Its schema is fed to `generate()`:

1. If `example` is present, use it verbatim. Spec authors always win.
2. `examples` (OpenAPI 3.1) — first entry.
3. `default` field — used as-is.
4. `enum` — first value (or random under `--dynamic`).
5. Otherwise type-based:
   - `string` → `"string"`, honoring `minLength`/`maxLength` and format hints
     (`uuid`, `email`, `date`, `date-time`, ...) under `--realistic`.
   - `integer` → `42`, clamped to `minimum`/`maximum`.
   - `number` → `0`, clamped to `minimum`/`maximum`.
   - `boolean` → `true`.
   - `array` → one example item (more if `minItems`).
   - `object` → recurse into properties.

Composition:
- `oneOf` / `anyOf` — **first branch** is rendered. Picking "the right branch"
  without a discriminator is guesswork, and guesswork silently returns the
  wrong shape, which is worse than being consistently wrong.
- `allOf` — object property-merge.

`$ref` handling: internal pointers (`#/components/schemas/Pet`) are resolved at
load time. External refs (HTTP, other files) are left as-is and render as
`null` — your spec should be self-contained for mocking.

## Example

```yaml
# petstore.yaml (excerpt)
paths:
  /pets:
    get:
      responses:
        '200':
          content:
            application/json:
              schema:
                type: array
                items:
                  $ref: '#/components/schemas/Pet'
components:
  schemas:
    Pet:
      type: object
      required: [id, name]
      properties:
        id:   { type: integer, example: 1 }
        name: { type: string,  example: Doug }
        tag:  { type: string,  example: dog }
```

```bash
$ curl -s localhost:3000/pets | jq
[
  {
    "id": 1,
    "name": "Doug",
    "tag": "dog"
  }
]
```

## `--validate` mode

With `--validate`, every POST/PUT/PATCH body is checked against the operation's
`requestBody` schema. Query and path parameters are checked too. Mismatches
return `422` with a machine-readable detail list:

```bash
$ curl -sS -X POST localhost:3000/items \
    -H 'content-type: application/json' \
    -d '{"name": "widget"}'
{
  "error": "request does not match spec",
  "details": [
    { "path": "qty", "message": "required" }
  ]
}
```

This is handy for contract testing: run openapi-mock with `--validate` in
frontend test suites and your HTTP client code will fail fast when a request
shape drifts from the spec.

## `--dynamic` and `--seed`

- Without `--dynamic`, every request to the same route returns the same body
  so snapshot tests are stable.
- `--dynamic` re-rolls the generator per request. Useful for stress tests.
- `--seed N` sets the base RNG seed. Same seed + same spec + same request
  sequence = same responses (reproducible across machines).

## Hot reload

- `--watch` watches the spec file and rebuilds routes on change.
- `SIGHUP` also triggers a reload, useful in containers.

## Non-goals

- **No OpenAPI 2.0 (Swagger)** — only OpenAPI 3.x. The ecosystem has moved.
- **No external `$ref` resolution** — we only walk `#/...` pointers.
- **No `x-faker` / `x-example` / mock-specific extensions** — vendor extensions
  are deliberately ignored so specs stay portable.
- **No response validation** against the spec (outbound responses always match
  because we generate them; inbound responses are not in scope).
- **`oneOf`/`anyOf` picks the first branch.** Without a discriminator this is
  the honest choice; we do not try to pick "the best fit".

## Development

```bash
npm install
npm test         # ≥20 vitest tests
npm run build
npm run dev      # tsx watch
```

Architecture:

- `src/generator.ts` — pure schema → example. Testable in isolation.
- `src/validator.ts` — pure request body/params → error list.
- `src/loader.ts` — YAML parse + internal `$ref` resolution.
- `src/installer.ts` — walks paths, installs Hono routes. The only
  side-effectful module.
- `src/main.ts` — CLI.

## License

MIT © 2026 SEN 合同会社

<!-- sen-publish:links -->
## Links

- 📝 dev.to: https://dev.to/sendotltd/mocking-an-openapi-spec-from-scratch-in-600-lines-of-typescript-48h8
<!-- /sen-publish:links -->
