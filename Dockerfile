# syntax=docker/dockerfile:1

# Build the client
FROM node:24.22.1 AS build

WORKDIR /app

ENV HUSKY=0

COPY package.json package-lock.json .npmrc ./
# Font Awesome Pro needs a token. Its packages are dev dependencies, because only
# the client build uses them, so the token is needed here and nowhere else.
RUN --mount=type=secret,id=fontawesome,env=FONTAWESOME_NPM_AUTH_TOKEN \
    npm ci "--//npm.fontawesome.com/:_authToken=${FONTAWESOME_NPM_AUTH_TOKEN}"

COPY . .
RUN npm run build

# Run the server. Node runs its TypeScript directly, so there is no server build.
FROM node:24.22.1-slim

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4001

COPY package.json package-lock.json ./
# Without dev dependencies there is no husky for the "prepare" script to run.
RUN npm ci --omit=dev --ignore-scripts

COPY --from=build /app/dist ./dist
COPY server ./server
COPY shared ./shared

# The volume for the database takes over this folder's owner.
RUN mkdir data && chown node:node data
USER node

EXPOSE 4001

CMD ["node", "server/index.ts"]
