FROM node:22-bookworm-slim

# Install ffmpeg and ca-certificates for video/HLS transcoding and HTTPS APIs
RUN apt-get update && \
    apt-get install -y --no-install-recommends ffmpeg ca-certificates && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Accept optional Vite build-time Firebase variables if passed via Railway
ARG VITE_FIREBASE_API_KEY
ARG VITE_FIREBASE_AUTH_DOMAIN
ARG VITE_FIREBASE_PROJECT_ID
ARG VITE_FIREBASE_STORAGE_BUCKET
ARG VITE_FIREBASE_MESSAGING_SENDER_ID
ARG VITE_FIREBASE_APP_ID
ARG VITE_FIREBASE_OAUTH_CLIENT_ID

COPY package.json package-lock.json ./
RUN npm ci --legacy-peer-deps

COPY . .

# Build Vite production frontend
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["npm", "start"]
