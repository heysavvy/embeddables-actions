# Embeddables Actions

GitHub Actions for Embeddables customers.

## `embeddables-build`

Runs `em build` as a standalone check before merge. It uses the consumer's installed `@embeddables/em-cli` from `node_modules/.bin` at the repository root. It does not install packages, upload project config, or deploy, and it does not need a deploy key. Keep your existing deploy workflow unchanged.

1. Add `.github/workflows/embeddables-build.yml` to the consumer repository. Replace `<released-ref>` with a reviewed commit SHA or release that includes `embeddables-build`. This example uses pnpm and Node 22; use the project's existing Node and package manager setup (for npm, omit the pnpm setup step, set `cache: npm`, and run `npm ci`).

   ```yaml
   name: Embeddables validation
   on:
     pull_request:
     merge_group:

   permissions:
     contents: read

   jobs:
     em-build:
       name: Embeddables Build
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@v4
           with:
             persist-credentials: false
         - uses: pnpm/action-setup@v4
         - uses: actions/setup-node@v4
           with:
             node-version: 22
             cache: pnpm
         - run: pnpm install --frozen-lockfile
         - uses: heysavvy/embeddables-actions/embeddables-build@<released-ref>
   ```

2. Run it on a PR, then require the **Embeddables Build** status check in the target branch's ruleset or branch protection (select GitHub Actions as the source if available). Use this job name only once in the consumer repository. Keep the default checkout so the PR check validates GitHub's merge commit and, when applicable, the merge queue check validates the merge group. If not using a merge queue, enable **Require branches to be up to date before merging** so a stale check cannot authorize a merge against a newer base. Do not add path filters or ignore failures on this required job.
3. On a pilot PR, confirm that a failing `em build` blocks merge and that a corrected revision passes the required check. If you use merge queue, verify the check also runs on a real `merge_group` event.

A required status check does not by itself prevent changes to the workflow definition. If contributors must not be able to weaken the gate, require code-owner review for workflow changes or use a centrally managed required workflow.

## `embeddables-deploy`

Deploys a Worker build to Embeddables hosting. Every push gets a commit URL and a branch URL on `embd.co`. A push to the app's production branch (usually `main`) also goes live on the production hostname and any custom domains.

Opening a pull request deploys its branch and comments the preview URL on it, one comment per app, even when the branch was pushed before the pull request existed. Later pushes to the branch update the preview. Pull requests from forks are skipped, because they cannot read the deploy key.

Static files are uploaded only when the app does not already have them, so a redeploy that changes only server code sends just the server bundle.

Before the hosting deploy, each run uploads `embeddables/config.yaml`, with each form merged with its `schema.yaml`, to the project config for that branch and full commit SHA. That replaces running `em deploy` by hand, so the dashboard's pages directory and forms follow the code. Hosting uses the published `@embeddables/deploy@0.3.2` vendor. Config upload keeps its direct PUT for now: the published client's error parser mishandles a JSON `null` response and retries a non-retryable 422. A failed upload does not stop the hosting deploy, but it fails the run. Page thumbnails still refresh only when the production branch deploys, and they read the config uploaded in the same run.

### Setup

1. In the Embeddables dashboard, open **Deployments**, register the app, and create a deploy key.
2. Add the key to the repository as the secret `EMBEDDABLES_DEPLOY_KEY`.
3. List the app in `embeddables/config.yaml`:

   ```yaml
   projectId: "<your project id>"
   hosting:
     apps:
       - slug: portal
         server: build/server
         client: build/client
   ```

   `server` and `client` are build output folders, relative to the repository root.

4. Add the workflow:

   ```yaml
   name: Deploy

   on:
     push:
     pull_request:
       types: [opened, reopened]

   permissions:
     contents: read
     pull-requests: write

   concurrency:
     group: deploy-${{ github.head_ref || github.ref_name }}
     cancel-in-progress: true

   jobs:
     deploy:
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@v4
           with:
             ref: ${{ github.event.pull_request.head.sha || github.sha }}
         # Replace with your project's install and build steps.
         - uses: actions/setup-node@v4
           with:
             node-version: 22
         - run: npm ci && npm run build
         - uses: heysavvy/embeddables-actions/embeddables-deploy@v3
           with:
             deploy-key: ${{ secrets.EMBEDDABLES_DEPLOY_KEY }}
   ```

### Inputs

| Input | Required | Default | |
|---|---|---|---|
| `deploy-key` | yes | | Project deploy key. Pass `secrets.EMBEDDABLES_DEPLOY_KEY`. |
| `app` | when config lists more than one app | | Hosting app slug to deploy. |
| `config` | no | `embeddables/config.yaml` | Config path from the repository root. |
| `api-origin` | no | `https://backend.embeddables.com` | Embeddables API origin. |
| `deploy-config` | no | `true` | Upload the branch's project config (like `em deploy`) before the hosting deploy. |

### Outputs

- `branch-url`: URL for the branch deploy.
- `commit-url`: URL for this commit's deploy.
- `uploaded-files`: number of static files this run uploaded.
- `total-files`: number of static files in the client build.

### Upgrading from `v2`

Change `@v2` to `@v3`. No new secret is needed: the config upload uses the same deploy key. Every form listed in `embeddables/config.yaml` needs its `embeddables/forms/<id>/schema.yaml` committed, or the upload fails and the run turns red. Set `deploy-config: 'false'` to keep the `v2` behavior. `v2` keeps working.

### Upgrading from `v1`

Change `@v1` to `@v2`. Inputs, config, and the pull request comment are the same. `v1` sends the whole build as one archive on every run and keeps working. `v2` checks which static files the app already has and uploads only the rest.

### Updating the deploy client

The action runs from its own checkout without `node_modules`, so it bundles a published copy of [`@embeddables/deploy`](https://www.npmjs.com/package/@embeddables/deploy) in `embeddables-deploy/vendor/deploy.mjs`. To move to another version, run `scripts/vendor-deploy.sh <version>` and commit the result.
