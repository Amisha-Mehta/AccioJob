# Twiggy Genie

Twiggy Genie is a food ordering assistant project built around a small commerce API and an authenticated MCP server. It uses the supplied Twiggy restaurant, dish, and intent dataset.

## Project status

This repository is being built in checkpoints. The current checkpoint imports and documents the dataset; the commerce API, MCP tools, and web agent are being added next.

## Dataset

The original JSON and CSV files live in [`data/`](data/). Keep the dataset IDs unchanged: external checks use IDs such as `R001` and `D0001`. See `data/README.md` for field definitions.

## Run locally

Requires Node.js 20 or later.

```sh
npm start
```

The API and MCP endpoint will be documented here as they land in the next checkpoint.

## Evaluation

The supplied 40 intents are in `data/intents.json`. A reproducible evaluation command will be added with the agent implementation; results will be recorded only after running it.

## Git workflow

Each implementation checkpoint is committed separately. To sync from GitHub, run `git pull --rebase origin main`; to publish local commits, run `git push origin main`.
