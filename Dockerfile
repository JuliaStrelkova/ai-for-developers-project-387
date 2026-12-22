# Tool versions match mise.toml.
FROM node:26.15.1-alpine AS frontend
WORKDIR /src
RUN npm install --global pnpm@12.30.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY frontend/package.json frontend/
RUN pnpm install --frozen-lockfile --filter frontend
COPY frontend frontend
RUN pnpm --dir frontend build

FROM golang:1.27.5-alpine AS backend
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /server ./cmd/server

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=backend /server /server
COPY --from=frontend /src/frontend/dist /dist
ENV STATIC_DIR=/dist PORT=8080
EXPOSE 8080
CMD ["/server"]
