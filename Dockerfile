FROM node:22-alpine

WORKDIR /app
COPY package.json ./
COPY bin/ ./bin/
COPY src/ ./src/
COPY README.md SKILL.md ./

ENV FANYI_BASE_URL=https://fanyi.supertt.icu

CMD ["node", "bin/cli.mjs"]
