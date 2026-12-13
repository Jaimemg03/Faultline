# Faultline

> Subraya zonas de código con colores por severidad mientras depuras. Las marcas se guardan, siguen al código cuando lo editas y avisan cuando el código marcado cambia.
> Editores: **VS Code** (v0.1) y **Zed** (v0.3, mediante un servidor LSP).

---

## 1. Visión

Al depurar, el desarrollador va identificando zonas: "esto rompe", "esto huele mal", "esto ya lo revisé". Hoy esa información se queda en la cabeza o en comentarios `// TODO` que ensucian el código.

**Faultline** permite marcar cualquier rango de código con un subrayado de color, sin tocar el fichero fuente. La marca se queda hasta que el usuario la quite.

### Diferenciación frente a lo que existe

| Extensión | Qué hace | Qué le falta |
|---|---|---|
| Bookmarks (alefragnani) | Marca líneas y permite saltar entre ellas | No marca rangos ni tiene severidad; es un icono, no un subrayado |
| Text Marker | Resalta todas las coincidencias de un texto | Marca por patrón, no por posición; no sirve para "esta zona exacta" |
| Better Comments / TODO Highlight / Comment Anchors | Colorea comentarios con palabras clave | Obliga a escribir en el código fuente |
| Marker Jump | Banderas de colores en líneas | Guardar es opcional; no marca rangos ni detecta cambios |
| zed-highlight (Zed) | Resalta palabras mediante LSP | Sin severidades, sin persistencia orientada a depurar |

**Lo propio de Faultline:** junta las cuatro cosas siguientes, que ninguna otra ofrece a la vez:

1. Marcas por rango que no modifican el código fuente.
2. 4 niveles de severidad orientados a depurar.
3. Anclaje robusto: la marca sigue al código y detecta cuándo cambia.
4. Funciona en VS Code y en Zed con un formato de datos común.

---

## 2. Niveles

| Nivel | Color por defecto | Uso | Severidad LSP |
|---|---|---|---|
| `danger` | `#E5484D` rojo | Danger zone: aquí está o puede estar el fallo | Error |
| `suspect` | `#F5A524` naranja | Sospechoso, por revisar | Warning |
| `note` | `#3B82F6` azul | Contexto o explicación | Information |
| `verified` | `#30A46C` verde | Revisado y correcto | Hint |
| *(stale)* | `#8B8D98` gris punteado | El código marcado cambió desde que se marcó | — |

---

## 3. Funcionalidades

### 3.1 MVP — v0.1 (VS Code)

- **Marcar** la selección (o la línea actual si no hay selección, sin el sangrado) con uno de los 4 niveles.
- **Multicursor**: una marca por cada selección.
- **Nota opcional** en cada marca ("Mark with Note…": elegir nivel y escribir nota).
- **Estilo de marca** configurable (`faultline.markStyle`): solo **punto de color en el margen** (gutter, por defecto), solo **subrayado** o **ambos**. La regla de vista general (overview ruler) siempre muestra la marca.
- **Subrayado** configurable (`wavy`, `solid`, `dashed`, `dotted`, `double`) y fondo tenue opcional.
- **Hover** con nivel, nota, fecha y botones *Remove* / *Still valid*.
- **Persistencia** hasta que el usuario borre la marca (ver §5).
- **Anclaje en vivo**: la marca se desplaza, crece o encoge al editar (ver §6).
- **Detección de cambios**: si se edita el texto marcado, la marca pasa a *stale* (gris punteado + "⟲ changed") hasta que el usuario confirme que sigue siendo válida.
- **Reubicación al abrir un fichero**: si cambió fuera del editor (git pull, cambio de rama), se busca el texto y la marca se recoloca; si no se encuentra, pasa a *stale*.
- **Panel lateral** en la vista *Run & Debug*: marcas agrupadas por nivel, con contador; clic para saltar; acciones en línea (confirmar, editar nota, borrar, cambiar nivel).
- **Navegación**: siguiente o anterior marca en el fichero (vuelve al principio al llegar al final; si el fichero no tiene marcas, salta a la primera del workspace).
- **Limpiar** marcas del fichero o todas (con confirmación).
- **Ocultar o mostrar** todas las marcas sin borrarlas.
- **Exportar a Markdown** (agrupado por nivel, con `fichero:línea`, nota y fragmento de código) para informes de bugs.
- **Problems panel** opcional: publicar las marcas como diagnósticos.

### 3.2 v0.2 — Integración con el depurador

- Al detenerse por una **excepción**, ofrecer marcar la línea como `danger`.
- Marcar como `verified` una zona por la que el depurador pasó sin fallo (opcional, con confirmación).
- Crear o quitar un **breakpoint** desde una marca, y una marca desde un breakpoint.
- Vigilar el fichero de marcas (FileSystemWatcher) para recargar cambios hechos por git o por otro editor.
- Filtros en el panel: por nivel, por fichero, solo *stale*.

### 3.3 v0.3 — Servidor LSP y Zed

- Sacar el núcleo a un servidor LSP (`faultline-lsp`) que publica las marcas como **diagnostics**; VS Code y Zed ya los muestran subrayados por severidad.
- Los comandos (marcar, quitar, cambiar nivel, confirmar) se exponen como **code actions**.
- Mismo fichero de persistencia que en VS Code, así las marcas se comparten entre los dos editores.
- Extensión de Zed en Rust compilado a WASM que arranca el servidor LSP.
- Servidor MCP local `faultline-mcp` (ver §3.4) en el mismo paquete npm; la extensión de Zed lo declara también como *context server*, así el agente de Zed lee las marcas aunque Zed no pinte colores propios.

### 3.4 v0.4 — Agents (IA agéntica, todo en local)

Faultline como **memoria de depuración compartida entre humano y agente**. Faultline no llama a ningún modelo ni a la red: es el agente del propio usuario (Claude Code, Copilot agent mode, Cursor, agente de Zed) quien lee y escribe marcas, siempre a través de `core`.

- **`faultline-mcp`**: servidor MCP local por stdio sobre `packages/core` (se adelanta en v0.3, junto a `faultline-lsp`). Herramientas: `list_marks` (filtros por nivel, fichero, stale, autor), `get_mark`, `add_mark`, `update_mark`, `confirm_mark`. Recurso `faultline://marks`. La extensión de VS Code lo registra sola.
- **Language Model Tools** de VS Code con las mismas herramientas (Copilot agent mode y `#faultline` en el chat).
- **Revisión de lo que edita el agente**: cada rango que el agente modifica se marca `suspect` con `author: "agent:<nombre>"` y `source: "agent-edit"`. Fuente: hook `PostToolUse` o `git diff` al terminar. El humano lo recorre con la navegación y lo pasa a `verified` o `danger`.
- **Guardia de zonas `verified`**: hook `PreToolUse` y regla en la skill. Por defecto avisa; con `faultline.agents.guard: "block"` bloquea la edición.
- **Tripwire de vuelta al agente**: si una marca `verified` pasa a *stale* por una edición del agente, el hook `Stop` se lo devuelve al agente ("cambiaste código verificado en `fichero:línea`: justifica o revierte"). Cierra el ciclo sin intervención humana.
- **Marcas propuestas**: el agente puede crear marcas, que nacen con `status: "proposed"` y se pintan distinto (borde punteado + icono) hasta que el humano las acepta. El agente nunca borra marcas humanas sin confirmación.
- **Libro de hipótesis**: al investigar un bug, el agente registra cada hipótesis como marca `suspect` con su razonamiento en la nota; las descartadas pasan a `verified`, la causa a `danger`. El razonamiento del agente queda visible en el editor y sobrevive entre sesiones.
- **"Fix with agent"**: botón en hover y panel sobre una marca: arma un prompt (`fichero:rango`, nota, código, marcas vecinas) y abre el chat del editor o lo copia.
- **Plugin "Faultline for agents"**: skill + MCP + hooks empaquetados para Claude Code y como agent plugin de VS Code.
- Todo opt-in por workspace: `faultline.agents.enabled` (defecto `false`).

### 3.5 v1.0 — Publicación

- Publicación en VS Code Marketplace, Open VSX, el registro de extensiones de Zed, el registro oficial MCP y los marketplaces de plugins de agentes.
- Icono, capturas y GIF de demo.
- Telemetría: **ninguna**.

### 3.6 Ideas futuras (no comprometidas)

- Anclaje con tree-sitter (función o bloque que contiene la marca) además del texto.
- Marcas ligadas a un commit (`git blame`) para ver cuándo cambió una zona `danger`.
- Exportar como issue de GitHub.

---

## 4. Comandos, atajos y ajustes (VS Code)

### Comandos (`Faultline: …`)

| ID | Título | Atajo (Win/Linux · Mac) |
|---|---|---|
| `faultline.markDanger` | Mark as Danger | `Ctrl+Shift+M 1` · `Cmd+Shift+M 1` |
| `faultline.markSuspect` | Mark as Suspect | `Ctrl+Shift+M 2` · `Cmd+Shift+M 2` |
| `faultline.markNote` | Mark as Note | `Ctrl+Shift+M 3` · `Cmd+Shift+M 3` |
| `faultline.markVerified` | Mark as Verified | `Ctrl+Shift+M 4` · `Cmd+Shift+M 4` |
| `faultline.markWithNote` | Mark with Note… | — |
| `faultline.remove` | Remove Mark | `Ctrl+Shift+M 0` |
| `faultline.changeLevel` | Change Level… | — |
| `faultline.editNote` | Edit Note… | — |
| `faultline.confirm` | Confirm Mark (still valid) | — |
| `faultline.next` / `faultline.previous` | Next / Previous Mark | `Ctrl+Shift+M ↓ / ↑` |
| `faultline.clearFile` / `faultline.clearAll` | Clear marks | — |
| `faultline.toggleVisibility` | Toggle Visibility | — |
| `faultline.exportMarkdown` | Export to Markdown | — |
| `faultline.reveal`, `faultline.removeById`, `faultline.confirmById` | Internos (hover y panel), ocultos en la paleta | — |

Todos los atajos son *chords* con prefijo `Ctrl+Shift+M` (`Cmd+Shift+M` en Mac), activos solo con el foco en el editor (`editorTextFocus`). Se eligió en lugar de `Ctrl+Alt+M` porque en teclados con AltGr (p. ej. español) `Ctrl+Alt` equivale a AltGr y el atajo no llega. Contrapartida: `Ctrl+Shift+M` es el atajo por defecto del panel *Problems* de VS Code; con el foco en el editor queda tapado por el prefijo (Problems sigue en el menú *View* o se puede reasignar).

Menú contextual del editor: submenú **Faultline** con marcar ×4, marcar con nota, quitar, cambiar nivel, editar nota y confirmar.

### Ajustes (`faultline.*`)

| Ajuste | Tipo | Defecto |
|---|---|---|
| `colors.danger` / `suspect` / `note` / `verified` | string (hex) | ver §2 |
| `underlineStyle` | `wavy \| solid \| dashed \| dotted \| double` | `wavy` |
| `highlightBackground` | boolean | `false` |
| `markStyle` | `gutter \| underline \| both` | `gutter` |
| `showInProblems` | boolean | `false` |
| `markStaleOnEdit` | boolean | `true` |
| `storageFile` | string | `.vscode/faultline.json` |

---

## 5. Persistencia

- **Ficheros dentro de un workspace**: `<carpeta>/.vscode/faultline.json` (ruta configurable). Si se añade a `.gitignore`, las marcas son personales; si se hace commit, se comparten con el equipo.
- **Ficheros sueltos** (fuera de cualquier carpeta): `globalState` del editor, solo en esa máquina.
- Guardado con *debounce* (~400 ms) y al desactivar la extensión.
- Multi-root: un fichero por carpeta del workspace.
- Nunca se crea un fichero vacío en una carpeta que nunca tuvo marcas.

### Formato (`version: 1`)

```json
{
  "version": 1,
  "marks": [
    {
      "id": "6f1c…",
      "file": "src/payments/charge.ts",
      "level": "danger",
      "span": { "start": { "line": 41, "character": 4 }, "end": { "line": 47, "character": 5 } },
      "text": "if (amount > limit) { … }",
      "note": "Doble cobro cuando el retry coincide con el webhook",
      "author": "human",
      "source": "manual",
      "stale": false,
      "createdAt": "2026-12-10T23:30:00.000Z",
      "updatedAt": "2026-12-10T23:30:00.000Z"
    }
  ]
}
```

Campos opcionales (reservados en v0.1 para la integración con agentes, §3.4; si faltan, la marca es humana y manual):

- `author`: `"human"` o `"agent:<nombre>"` (por ejemplo `"agent:claude-code"`).
- `source`: origen de la marca, por ejemplo `"manual"`, `"debugger"`, `"agent-edit"`, `"mcp"`.
- `status` (v0.4): `"proposed"` para marcas de agente aún no aceptadas por el humano.

Este formato es **el contrato común** entre la extensión de VS Code, el servidor LSP y el servidor MCP.

---

## 6. Anclaje (núcleo del proyecto)

Lógica **pura** (sin `vscode`), en `packages/core`, con tests unitarios.

1. **En vivo** (`shiftRange`): para cada edición `{offset, length, newLength}` sobre la versión anterior del documento:
   - Edición antes de la marca → la marca se desplaza.
   - Edición después → sin cambios.
   - Edición dentro → el final se ajusta y la marca queda `touched`, que la pasa a *stale*.
   - Solape parcial → se recorta o amplía y queda `touched`.
   - Una inserción justo al inicio cuenta como "antes"; justo al final, como "después".
   - Se mantiene una caché `id → offsets` por documento abierto, porque el evento de cambio llega con el documento ya modificado.
2. **Al abrir** (`relocate`):
   - El texto sigue en la posición guardada → se mantiene.
   - Si no → se busca la aparición exacta más cercana a la posición original y la marca se mueve allí.
   - No se encuentra → se mantiene la posición (ajustada al tamaño del documento) y la marca pasa a `stale`.
3. **Confirmar**: el usuario indica que sigue siendo válida → se guarda el texto actual del rango y se quita `stale`.

Casos de test mínimos: insertar o borrar antes, dentro, después y en los bordes; solapes parciales; varios cambios en un mismo evento (multicursor); reubicación con texto duplicado; documento acortado; marca vacía.

---

## 7. Arquitectura

```
faultline/
├─ packages/
│  ├─ core/            # TS puro: tipos, anclaje, formato de fichero, export Markdown
│  │  ├─ src/types.ts
│  │  ├─ src/anchor.ts
│  │  ├─ src/format.ts        # leer/escribir/validar faultline.json
│  │  ├─ src/export.ts
│  │  └─ test/
│  ├─ vscode/          # Extensión de VS Code (v0.1)
│  │  ├─ src/extension.ts     # activate(): conecta todo
│  │  ├─ src/store.ts         # MarkStore: memoria + persistencia + eventos
│  │  ├─ src/tracker.ts       # anclaje en vivo y reubicación al abrir
│  │  ├─ src/decorations.ts   # gutter, subrayados, ruler, hover, diagnostics
│  │  ├─ src/tree.ts          # panel lateral
│  │  ├─ src/commands.ts
│  │  └─ package.json         # contribuciones: comandos, menús, vistas, ajustes
│  ├─ lsp/             # faultline-lsp + faultline-mcp (v0.3), Node, publicado en npm
│  └─ zed/             # Extensión de Zed (v0.3), Rust → WASM, arranca faultline-lsp
├─ docs/
├─ .github/workflows/  # CI: lint, test, build; release con vsce/ovsx
└─ README.md
```

### Flujo en VS Code

`MarkStore` (fuente única de verdad) → emite `onDidChange` → `Decorator` repinta, `TreeProvider` refresca y `Tracker` reconstruye la caché de offsets. `Tracker` escucha `onDidChangeTextDocument` y actualiza los spans en lote (`updateMany`) sin disparar una reconstrucción recursiva.

### Detalles técnicos

- Subrayado: `textDecoration: "underline <style> <color> 2px; text-underline-offset: 3px"`.
- Los iconos del gutter y del panel son SVG generados en `globalStorageUri`, con el color en el nombre del fichero para invalidar la caché de VS Code.
- Hover con `MarkdownString` de confianza limitada (`isTrusted.enabledCommands`), solo para `removeById` y `confirmById`.
- Activación: `onStartupFinished`.
- `engines.vscode`: `^1.90.0`.

### Zed: limitaciones y enfoque

- Hoy las extensiones de Zed solo aportan lenguajes, depuradores, servidores MCP, temas e iconos; **no pueden pintar decoraciones**.
- Por eso se usa un servidor LSP: marcas como diagnostics (subrayado por severidad) y comandos como code actions. Es el mismo enfoque que usa zed-highlight.
- La extensión se escribe en Rust compilado a WASM y se publica añadiéndola como submódulo de `zed-industries/extensions`.
- **Riesgos**: el color lo decide el tema de Zed según la severidad (los colores personalizados no se aplican), y la severidad *Hint* puede no subrayarse; hay que verificarlo en un prototipo antes de comprometer v0.3.

---

## 8. Stack y convenciones

- TypeScript `strict`, ES2022, CommonJS (extensión) y Node ≥ 20.
- Monorepo con npm workspaces (o pnpm).
- Tests: `node:test` para `core`; `@vscode/test-electron` para pruebas de integración de la extensión.
- Lint y formato: ESLint y Prettier.
- Commits: Conventional Commits.
- Empaquetado: `@vscode/vsce` y `ovsx`.
- Licencia: MIT.
- Interfaz y README en inglés (mercado internacional); documentación interna en español si se prefiere.

---

## 9. Hoja de ruta

| Versión | Objetivo | Criterio de "hecho" |
|---|---|---|
| 0.1 | MVP en VS Code (§3.1) | Marcar, persistir, seguir ediciones, *stale*, panel, export; tests de `core` en verde |
| 0.2 | Depurador y watcher (§3.2) | Marcado desde excepción; recarga tras `git pull` |
| 0.3 | LSP, MCP y Zed (§3.3) | Las mismas marcas visibles en ambos editores con un solo `faultline.json`; un agente lista y crea marcas por MCP |
| 0.4 | Agents (§3.4) | Las ediciones del agente aparecen como `suspect`; la guardia avisa al tocar `verified`; todo en local y opt-in |
| 1.0 | Publicación (§3.4) | Publicada en Marketplace, Open VSX y Zed, con demo |

### Primeros pasos

1. Crear el repositorio `faultline` con la estructura de §7, la licencia MIT y el `.gitignore` de Node.
2. `packages/core`: tipos, `shiftRange`, `relocate` y sus tests.
3. `packages/vscode`: `package.json` con las contribuciones de §4, y después store → tracker → decorations → tree → commands.
4. Probar con F5 (Extension Development Host) en un proyecto real.
5. Configurar CI en GitHub Actions.

---

## 10. Instrucciones para Claude en este proyecto

- Este documento es la especificación de referencia; si algo cambia, actualizarlo primero.
- Mantener `packages/core` libre de dependencias de `vscode`.
- Cada cambio en el anclaje lleva sus tests.
- No añadir telemetría ni llamadas de red. La integración con IA tampoco llama a modelos: la hace el agente del usuario vía MCP, tools o hooks locales.
- Respuestas breves y directas; código completo solo cuando se pida.
