# GitHub repository automation

`workflows/ci.yml` validates the active web application with Bun 1.3.14, workspace
format/type checks, web lint, and a Next.js production build. Native Android/iOS builds are deferred
and are deliberately not part of this workflow. There are no initialized Python services yet, so
uv checks are added with the first real Python workspace rather than as a placeholder job.
