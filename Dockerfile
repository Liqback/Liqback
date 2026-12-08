# Liqback keeper worker. Run ONE replica.
# The web app deploys to Vercel; this image is only the long-running keeper
# (`npm run keeper`): it watches Phoenix prices, publishes touch proofs and
# resolves cover pools on Solana devnet.
FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
# tsx and dotenv are dev dependencies, and the keeper runs through tsx.
RUN npm ci --include=dev --no-audit --no-fund

# The keeper imports keeper/, src/lib/ and src/config/ (the Wick Tape settings); tests/keeper-image.test.ts
# fails when it imports anything these lines do not copy.
COPY tsconfig.json ./
COPY keeper ./keeper
COPY src/lib ./src/lib
COPY src/config ./src/config

ENV NODE_ENV=production \
    NEXT_PUBLIC_SOLANA_CLUSTER=devnet \
    PORT=8080 \
    KEEPER_STORE_PATH=/data/keeper-store.json

EXPOSE 8080
CMD ["node_modules/.bin/tsx", "keeper/index.ts"]
