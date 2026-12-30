FROM node:22-alpine
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/admin-portal/package.json ./apps/admin-portal/
COPY apps/client-portal/package.json ./apps/client-portal/

RUN npm install --workspace=@stonebridge/client-portal --workspace=@fleet-core/shared --include-workspace-root

COPY packages/shared ./packages/shared
COPY apps/client-portal ./apps/client-portal

WORKDIR /app/apps/client-portal
EXPOSE 5174
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]
