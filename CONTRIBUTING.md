# Contributing to Pinpoint

Use a supported Node.js release with npm and ripgrep. Start with `npm ci` and `npm test`. Use `npm run format` for TypeScript and tests. Keep examples synthetic. Avoid including customer paths, API keys, source fragments, private endpoints or proprietary rules in issues and test fixtures.

See [the architecture guide](docs/ARCHITECTURE.md) for the adapter boundaries and [the validation guide](docs/VALIDATION.md) for offline checks, hidden host tests, live model experiments and packaging.

A navigation change should include the expected symbol location and at least one negative example. For a cache change, test an editor restart and a changed source. For a provider change, test cancellation and error handling without a real API key. Keep ordinary hover and local scope navigation independent of model connectivity.
