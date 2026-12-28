FROM node:22-alpine AS base
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/db/package.json ./packages/db/
COPY packages/s3/package.json ./packages/s3/

ARG SERVICE
COPY services/${SERVICE}/package.json ./services/${SERVICE}/

RUN npm install --workspaces --include-workspace-root

COPY packages ./packages
COPY services/${SERVICE} ./services/${SERVICE}

ENV SERVICE_NAME=${SERVICE}
CMD ["sh", "-c", "npx tsx services/${SERVICE_NAME}/src/index.ts"]
