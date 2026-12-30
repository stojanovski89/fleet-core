FROM node:22-alpine
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/admin-portal/package.json ./apps/admin-portal/
COPY apps/client-portal/package.json ./apps/client-portal/

RUN npm install --workspace=@fleet-core/admin-portal --workspace=@fleet-core/shared --include-workspace-root

COPY packages/shared ./packages/shared
COPY apps/admin-portal ./apps/admin-portal

WORKDIR /app/apps/admin-portal
EXPOSE 5173
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]
