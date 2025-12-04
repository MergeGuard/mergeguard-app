# Contributing to ReviewStack

Thanks for helping improve ReviewStack! This document captures the basics required to get a local instance running and outlines the most common developer workflows.

## Local development quickstart

1. Use Node.js 20 or newer and enable Corepack (bundled with Node) to ensure the correct Yarn version is available:
   ```bash
   corepack enable
   ```
2. Install dependencies:
   ```bash
   yarn install
   ```
3. Build and run the Probot app:
   ```bash
   yarn start
   ```
4. Use `.github/reviewstack.example.yml` as a starting point for repository configuration. The app currently logs the loaded rules for each pull request event and will enforce approvals and automation behaviors in subsequent iterations.

During active development you can use the faster TypeScript reload loop:
```bash
yarn dev
```

## Useful scripts

- `yarn build` – Compile the TypeScript sources to `dist/`.
- `yarn start` – Build the project and start Probot from the compiled output.
- `yarn dev` – Run the app directly with `ts-node-dev` for rapid feedback while editing `src/`.

If you run into dependency issues, run `corepack yarn install` to respect the pinned Yarn version defined in `package.json`'s `packageManager` field.
