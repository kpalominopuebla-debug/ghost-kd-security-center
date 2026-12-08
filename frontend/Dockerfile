FROM node:22-alpine AS build
WORKDIR /app
COPY . .
RUN npm ci && npm run build && rm -rf node_modules .nuxt

FROM node:22-alpine
WORKDIR /app
COPY --from=build /app/.output ./.output
USER node
EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
