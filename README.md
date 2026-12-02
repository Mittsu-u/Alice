<div align="center">

# Alice

**Un notch y un dock para Windows, con personalidad.**

*A notch and dock for Windows, with personality.*

</div>

---

Alice reemplaza la barra de tareas de Windows con un dock y agrega un notch
en la parte de arriba de la pantalla para la música, los controles rápidos,
el calendario, el temporizador y más.

## Qué tiene

- **Notch:** reloj y widgets de estado, reproductor con volumen por app,
  calendario y temporizador, centro de control (Wi-Fi, Bluetooth, volumen,
  brillo), bandeja para pasar archivos al celular con un código QR y modo
  punto para esconderlo en una esquina.
- **Dock:** apps ancladas y abiertas, vistas previas de ventanas, iconos
  ocultos, mezclador de volumen por app y botón de mostrar escritorio.
- **Modo juego** *(experimental)*: el notch a la mano en juegos a pantalla
  completa, con atajo configurable, activación automática por juego, aviso
  animado y ahorro de recursos.
- **Apariencia:** tema oscuro, claro, color propio o según el fondo de
  pantalla, con opacidad independiente para el notch y el dock.

## Instalación

Descarga el instalador `Alice_x.y.z_x64-setup.exe` de la página de
[Releases](https://github.com/Mittsu-u/alice/releases) y ejecútalo.

Las actualizaciones no son automáticas: cada versión nueva se descarga desde
esa página.

Si usabas **Bloom**, la primera vez que abras Alice se copian tu
configuración, tus apps ancladas y tus datos.

## Compilar

Necesitas [Bun](https://bun.sh) y [Rust](https://rustup.rs).

```
bun install
bun run tauri build
```

## Créditos y licencia

Alice es una versión modificada de **[Bloom](https://github.com/little-systems/bloom)**,
creado por **sehaz** ([SehajveerSingh2005](https://github.com/SehajveerSingh2005))
y little-systems. Gran parte de su diseño, animaciones y código vienen de
Bloom; gracias por hacerlo libre.

Como Bloom, Alice se distribuye bajo la licencia
**[GNU GPL-3.0](LICENSE)**: puedes usarla, estudiarla, modificarla y
compartirla, siempre que tu versión también sea GPL-3.0 y con su código
disponible.

Copyright © 2026 Mittsu-u (Alice).
Copyright © 2026 Sehajveer Singh y colaboradores de Bloom.
