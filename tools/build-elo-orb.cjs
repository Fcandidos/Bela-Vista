// Empacota o orbe de partículas do Elo (Three.js) para o site Bela Vista, sem alterar o projeto do Elo.
const fs = require("fs");
const path = require("path");
const ELO = "C:/Users/fabio/Desktop/CMAA IA - ROBSON/frontend";
const esbuild = require(ELO + "/node_modules/esbuild");

const entry = path.join(__dirname, "entry.ts");
fs.writeFileSync(entry, `
import { createOrb } from "${ELO}/src/orb.ts";
import { createWeatherCard } from "${path.join(__dirname, "weather-card.ts").split(path.sep).join("/")}";
(window as any).EloOrb = { create: createOrb };
(window as any).EloWeather = { create: createWeatherCard };
import { createAudioCaptureGuard } from "${ELO}/src/audio-capture-guard.ts";
(window as any).EloMicGuard = { create: createAudioCaptureGuard };
`);

const rewrite = {
  name: "rewrite-elo-orb",
  setup(b) {
    b.onLoad({ filter: /frontend[\\/]src[\\/].*\.ts$/ }, (args) => {
      let s = fs.readFileSync(args.path, "utf8");
      // o orbe do Elo ocupa a janela inteira; no site ele ocupa o tamanho do canvas
      s = s.replace(/window\.innerWidth/g, "(((window as any).__eloOrbSize && (window as any).__eloOrbSize().w) || window.innerWidth)")
           .replace(/window\.innerHeight/g, "(((window as any).__eloOrbSize && (window as any).__eloOrbSize().h) || window.innerHeight)");
      // imagens: relativas à pasta elo-assets/ do site
      s = s.replace(/(['"`])\/((?:elo|maya)-(?:bust-reference|waves-bg)\.png)\1/g, "$1elo-assets/$2$1");
      return { contents: s, loader: "ts", resolveDir: path.dirname(args.path) };
    });
  },
};

esbuild.build({
  entryPoints: [entry],
  bundle: true,
  minify: true,
  format: "iife",
  target: ["es2020"],
  outfile: process.argv[2],
  plugins: [rewrite],
  nodePaths: [ELO + "/node_modules"],
  legalComments: "none",
  logLevel: "info",
}).catch(() => process.exit(1));
