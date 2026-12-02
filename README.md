<div align="center">

<img src="docs/banner.svg" alt="Alice: un notch y un dock para Windows, con personalidad" width="100%" />

<br />

[![Versión](https://img.shields.io/github/v/release/Mittsu-u/Alice?include_prereleases&label=versi%C3%B3n&color=f4f4f5&labelColor=0b0b0d&style=flat-square)](https://github.com/Mittsu-u/Alice/releases)
[![Windows 10 y 11](https://img.shields.io/badge/Windows-10%20%C2%B7%2011-f4f4f5?labelColor=0b0b0d&style=flat-square)](#instalación)
[![Hecha con Tauri 2](https://img.shields.io/badge/hecha%20con-Tauri%202-f4f4f5?labelColor=0b0b0d&style=flat-square)](https://tauri.app)
[![Licencia GPL-3.0](https://img.shields.io/badge/licencia-GPL--3.0-f4f4f5?labelColor=0b0b0d&style=flat-square)](LICENSE)

**[Descargar](https://github.com/Mittsu-u/Alice/releases/latest)** ·
[Qué hago](#qué-hago) ·
[Instalación](#instalación) ·
[Compilar](#compilar) ·
[Créditos](#créditos-y-licencia) ·
[English](#in-english)

</div>

---

> **¡Hola! Soy Alice.** Vivo arriba de tu pantalla, en el notch, y abajo me
> encargo de tu barra de tareas. Te enseño lo que suena, te aviso cuando algo
> pasa y, si me abres la configuración, te recibo con cara de contenta.

## Qué hago

### Arriba: el notch

| | |
|---|---|
| **La hora y tus cosas** | Reloj con clima, batería, disco y red a los lados. Me escondo en una esquina con el botón de la rueda (modo punto). |
| **Tu música** | Portada, controles, barra de progreso y volumen por app. Mi carita corona el reproductor. |
| **Centro de control** | Wi-Fi, Bluetooth, modo del dock y del notch, volumen y brillo. |
| **Calendario y temporizador** | Lado a lado; el temporizador tiene un anillo que se va llenando. |
| **Dispositivos** | Bocinas, audífonos y lo que tengas conectado, con su batería. |
| **Repisa** | Suelta archivos en mí y pásalos a tu celular con un código QR. |

### Abajo: el dock

Tus apps ancladas y abiertas, de pie sobre una repisa. Las abiertas marcan una
muesca y entre grupos pongo una florecita. Te muestro miniaturas de las
ventanas, los iconos ocultos de la bandeja, un mezclador de volumen por app y
la franjita para ir al escritorio. En el escritorio soy una cápsula; con una
ventana maximizada me estiro de lado a lado.

### A los lados: volumen y brillo

Barras finas con perilla que salen al cambiar el volumen o el brillo, con la
opacidad que tú elijas.

### Modo juego *(experimental)*

Me quedo a la mano en juegos a pantalla completa: atajo configurable, activación
automática al abrir tus juegos, un aviso animado y ahorro de recursos.

### Mi carita

Tengo una cara de verdad y más de veinte expresiones que se transforman de una
a otra: me pongo contenta, guiño, me sonrojo, me mareo si cambias de pestaña muy
rápido, me asusto si vas a apagarme y me duermo si me dejas sola. Y solo hay una
Alice: si abres la configuración o subes el volumen, me ves ir para allá.

## Instalación

1. Descarga `Alice_x.y.z_x64-setup.exe` de la
   [última versión](https://github.com/Mittsu-u/Alice/releases/latest).
2. Ejecútalo. Windows SmartScreen puede avisar porque el instalador no está
   firmado: elige **Más información → Ejecutar de todas formas**.

Necesitas Windows 10 u 11 de 64 bits. Las actualizaciones no son automáticas:
cada versión nueva se descarga desde [Releases](https://github.com/Mittsu-u/Alice/releases).

Si usabas **Bloom**, la primera vez que me abras copio tu configuración, tus
apps ancladas y tus datos.

## Compilar

Necesitas [Bun](https://bun.sh) y [Rust](https://rustup.rs).

```
bun install
bun run tauri build
```

El instalador queda en `src-tauri/target/release/bundle/nsis/`.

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

---

## In English

**Alice** is a notch and dock for Windows 10 and 11, with a personality. The
notch at the top of the screen shows the time, your music, quick controls, a
calendar and timer, your devices and a shelf to send files to your phone. The
dock replaces the taskbar. Alice has a face with over twenty expressions that
morph into each other, and she travels between the notch, Settings and the
volume and brightness bars.

Download the installer from the [latest release](https://github.com/Mittsu-u/Alice/releases/latest).
Alice is based on [Bloom](https://github.com/little-systems/bloom) by sehaz and
is licensed under [GPL-3.0](LICENSE).
