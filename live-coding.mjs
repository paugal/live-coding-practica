#!/usr/bin/env node
// Sesión de live coding: guarda cómo escribes, ejecuta tus tests y lo apunta todo.
//
// Uso:  node live-coding.mjs solucion.ts [minutos]
//   · Enter (línea vacía) → ejecuta la solución: comprueba tipos y pasa tus tests.
//   · Texto + Enter       → guarda una nota con la hora («miro docs de Map», «atascado»).
//   · Ctrl+C              → termina. Sube a Claude el .jsonl que aparece junto a tu solución.
//
// Antes de empezar: activa el autoguardado del editor (VS Code: Archivo → Guardado automático).
// Necesita Node 18+. La primera vez descarga tsx y typescript con npx.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import readline from "node:readline";
import { exec } from "node:child_process";

const archivo = process.argv[2];
const minutos = Number(process.argv[3] ?? 25);
if (!archivo) {
  console.log("Uso: node live-coding.mjs solucion.ts [minutos]");
  process.exit(1);
}

const PLANTILLA = `// 1. Dudas y ejemplos (como comentarios), antes de programar.
// 2. Plan en 2-3 líneas y complejidad esperada.



// --- Tests: añade tus casos con test(nombre, obtenido, esperado) ---



function test<T>(nombre: string, obtenido: T, esperado: T): void {
  const ok = JSON.stringify(obtenido) === JSON.stringify(esperado);
  console.log(ok ? \`✅ \${nombre}\` : \`❌ \${nombre}: esperaba \${JSON.stringify(esperado)}, salió \${JSON.stringify(obtenido)}\`);
}
`;

const ruta = path.resolve(archivo);
if (!fs.existsSync(ruta) || fs.readFileSync(ruta, "utf8").trim() === "") fs.writeFileSync(ruta, PLANTILLA);

const pad = (n) => String(n).padStart(2, "0");
const d = new Date();
const sello = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
const salida = path.join(path.dirname(ruta), `${path.parse(ruta).name}-sesion-${sello}.jsonl`);
const q = `"${ruta}"`;

const escribir = (obj) => fs.appendFileSync(salida, JSON.stringify(obj) + "\n");
const recorta = (s, n = 3000) => (s.length > n ? s.slice(0, n) + "\n…(recortado)" : s);

function sh(cmd, timeout = 15000) {
  return new Promise((res) => {
    const t0 = Date.now();
    exec(cmd, { timeout, maxBuffer: 1 << 20, cwd: path.dirname(ruta) }, (err, stdout, stderr) => {
      const code = err ? (err.killed ? "timeout" : err.code ?? 1) : 0;
      res({ code, stdout: String(stdout), stderr: String(stderr), ms: Date.now() - t0 });
    });
  });
}

// Usa tsx y tsc si ya están instalados; si no, npx.
async function herramienta(local, remoto) {
  const r = await sh(`${local} --version`, 20000);
  if (r.code === 0) return { cmd: local, version: r.stdout.trim() };
  const n = await sh(`${remoto} --version`, 180000);
  return { cmd: remoto, version: n.code === 0 ? n.stdout.trim() : "no disponible" };
}

console.log("Preparando (la primera vez puede tardar un minuto)…");
const tsx = await herramienta("tsx", "npx --yes tsx");
const tsc = await herramienta("tsc", "npx --yes -p typescript tsc");
if (tsx.version === "no disponible") {
  console.log("No he podido preparar tsx. Comprueba tu conexión o instala tsx con: npm i -g tsx");
  process.exit(1);
}

const inicio = Date.now();
const segundos = () => Math.round((Date.now() - inicio) / 1000);
const reloj = (t) => `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;

escribir({
  tipo: "inicio",
  archivo: path.basename(ruta),
  fecha: d.toISOString(),
  minutos,
  entorno: { node: process.version, so: `${os.platform()} ${os.release()}`, tsx: tsx.version, tsc: tsc.version },
});

let anterior = null;
let versiones = 0;
function comprobar() {
  let contenido;
  try {
    contenido = fs.readFileSync(ruta, "utf8");
  } catch {
    return; // el editor puede estar reescribiendo el archivo
  }
  if (contenido !== anterior) {
    anterior = contenido;
    versiones++;
    escribir({ tipo: "version", t: segundos(), contenido });
  }
}

let ejecutando = false;
async function ejecutar() {
  if (ejecutando) return;
  ejecutando = true;
  comprobar(); // la versión exacta que se ejecuta
  const t = segundos();
  console.log(`\n▶ [${reloj(t)}] Ejecutando…`);
  const tiposCmd = `${tsc.cmd} --noEmit --strict --target es2022 --lib es2022,dom --skipLibCheck ${q}`;
  const [tipos, run] = await Promise.all([
    tsc.version === "no disponible" ? Promise.resolve({ stdout: "", code: 0 }) : sh(tiposCmd),
    sh(`${tsx.cmd} ${q}`),
  ]);
  const erroresTipo = (tipos.stdout.match(/error TS\d+/g) || []).length;
  const pasan = (run.stdout.match(/✅/g) || []).length;
  const fallan = (run.stdout.match(/❌/g) || []).length;
  escribir({
    tipo: "ejecucion",
    t,
    erroresTipo,
    tipos: recorta(tipos.stdout),
    exit: run.code,
    salida: recorta(run.stdout),
    error: recorta(run.stderr),
    pasan,
    fallan,
    ms: run.ms,
  });
  if (erroresTipo) console.log(tipos.stdout.split("\n").slice(0, 6).join("\n"));
  if (run.stdout) process.stdout.write(run.stdout);
  if (run.stderr) process.stdout.write(run.stderr.split("\n").slice(0, 8).join("\n") + "\n");
  const aviso = run.code === "timeout" ? " · ⚠️ más de 15 s: ¿bucle infinito?" : "";
  console.log(`— ${pasan} ✅ · ${fallan} ❌ · ${erroresTipo} errores de tipos${aviso}\n`);
  ejecutando = false;
}

let terminado = false;
function terminar() {
  if (terminado) return;
  terminado = true;
  comprobar();
  escribir({ tipo: "fin", t: segundos() });
  console.log(`\n\nListo (${reloj(segundos())}, ${versiones} versiones). Sube este archivo a Claude:\n${salida}\n`);
  process.exit(0);
}

console.log(`\nGrabando ${path.basename(ruta)} · tiempo: ${minutos} min`);
console.log("Enter = ejecutar · texto + Enter = nota · Ctrl+C = terminar\n");

comprobar();
setInterval(comprobar, 500);

let avisos = 0;
setInterval(() => {
  const m = Math.floor(segundos() / 60);
  if (m > avisos && m % 5 === 0 && m < minutos) console.log(`⏱  ${m} min`);
  if (m >= minutos && avisos < minutos) console.log(`⏰ ${minutos} min. Termina la idea y para con Ctrl+C.`);
  avisos = Math.max(avisos, m);
}, 1000);

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (linea) => {
  const texto = linea.trim();
  if (!texto) return void ejecutar();
  escribir({ tipo: "nota", t: segundos(), texto });
  console.log(`📝 Nota guardada [${reloj(segundos())}]`);
});
rl.on("close", () => setTimeout(terminar, 200));
process.on("SIGINT", terminar);
process.on("SIGTERM", terminar);
