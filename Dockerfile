# Ai Run Coach server + website (server/, client/, shared/schema.ts).
# Explicit recipe so hosts don't guess the stack — the repo also holds Android/Gradle
# projects, which made Railway's auto-builder pick Java.
#
# Same steps as Replit's deployment: npm ci → npm run build → npm run start.
FROM node:20-bookworm-slim

WORKDIR /app

# Fonts for the share images: share-image-service.ts draws them as SVG and sharp
# (librsvg) renders the text with system fonts. The slim image has none, so every
# label and number came out blank after the move from Replit (whose Nix env had them).
# Inter is the SVGs' first available family; DejaVu covers other Latin/symbols;
# Noto CJK covers Japanese/Chinese/Korean runner names.
# ffmpeg encodes the Session Ring share video (share-session-ring-video.ts).
RUN apt-get update \
  && apt-get install -y --no-install-recommends fontconfig fonts-inter fonts-dejavu-core fonts-noto-cjk ffmpeg \
  && fc-cache -f \
  && rm -rf /var/lib/apt/lists/*

# Install dependencies first so this layer is cached between code-only changes.
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# Source (see .dockerignore for what's left out), then build the web app
# (vite → dist/public) and the server bundle (esbuild → server_dist/).
COPY . .
RUN npm run build

ENV NODE_ENV=production
# The host provides PORT; the server falls back to 3000.
EXPOSE 3000
CMD ["npm", "run", "start"]
