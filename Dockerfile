# Build stage
FROM node:22-slim AS builder

WORKDIR /app

# Install git (required for GitHub dependencies)
RUN apt-get update && apt-get install -y git && rm -rf /var/lib/apt/lists/*

# Copy package files (.npmrc carries legacy-peer-deps for the baileys peer conflict)
COPY package*.json .npmrc ./
COPY prisma ./prisma/

# Install dependencies
RUN npm ci

# Copy source code
COPY . .

# Generate Prisma Client
RUN npx prisma generate

# Build the application
RUN npm run build

# Production stage
FROM node:22-slim AS production

WORKDIR /app

# Install git (required for GitHub dependencies)
RUN apt-get update && apt-get install -y git && rm -rf /var/lib/apt/lists/*

# Copy package files (.npmrc carries legacy-peer-deps for the baileys peer conflict)
COPY package*.json .npmrc ./

# Install only production dependencies
RUN npm ci --omit=dev

# Copy Prisma schema and generate client.
# Pin the CLI to the same version as @prisma/client (6.19.3): this stage runs
# `npm ci --omit=dev`, so the prisma devDependency is absent and a bare
# `npx prisma` would fetch the latest major (7.x), which rejects the v6
# `datasource.url` schema and must match the client version anyway.
COPY prisma ./prisma/
RUN npx prisma@6.19.3 generate

# Copy built application from builder stage
COPY --from=builder /app/dist ./dist

# Expose application port
EXPOSE 3000

# Start the application
CMD ["node", "dist/main"]
