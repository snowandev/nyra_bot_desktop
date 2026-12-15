# Registro de cambios

Lo que cambia en cada versión de Nyra Bot. Las mismas notas en inglés están en [CHANGELOG.md](CHANGELOG.md).

## 0.9.9 · 2026-12-15

### Novedades
- Cada carpeta tiene su propio inicio. Desde ahí empiezas conversaciones que se quedan en la carpeta, ves las que ya tiene ordenadas por fecha con su última frase, buscas por título y abres los archivos que adjuntaste en ellas.
- Elige un color para cada carpeta, uno de los seis de Nyra u otro con el selector. Se ve en la barra lateral, en su inicio y en sus conversaciones.

### Mejoras
- Si Nyra quiere recordar algo después de leer contenido de fuera de la conversación, como una página web o un archivo, ahora te pregunta antes de guardarlo.
- Al aprobar varios comandos a la vez, solo se aprueban los que leen sin cambiar nada, y solo los que viste en la lista. Los demás se aprueban desde su tarjeta.
- El aviso de datos sensibles encuentra más contraseñas y claves, también las que están en comentarios o dentro de una dirección web.
- Nyra usa menos memoria después de abrir muchas conversaciones, y el inicio de una carpeta carga más rápido.

### Arreglos
- Una presentación o una hoja de cálculo preparada para engañar ya no puede llenar la memoria al abrirla.

## 0.9.8 · 2026-12-02

### Novedades
- Nyra puede repartir un pedido grande en tareas que trabajan al mismo tiempo, cada una con su propio contexto y sus herramientas, y luego responderte con lo que encontraron. Por ejemplo, revisar la seguridad de un proyecto por partes. En la respuesta ves cada tarea, qué está haciendo y su informe, y puedes detener una sin detener las demás.
- Si varios comandos esperan tu permiso a la vez, sobre la caja de texto aparece un aviso para revisarlos o aprobarlos todos. Los que borran archivos, usan sudo o descargan y ejecutan algo se revisan uno por uno.

### Mejoras
- Nyra calcula mejor cuánto espacio le queda en el contexto: aprende de los tokens reales de cada modelo y, si un modelo de Ollama no está cargado, pregunta su tamaño real antes de empezar.
- Si no queda espacio para leer archivos de la carpeta, Nyra lo dice al terminar y te sugiere cómo liberarlo.
- Con una API de pago, Nyra te pregunta antes de lanzar tareas en paralelo.
- Si el proveedor pide esperar por exceso de peticiones, la tarea espera y vuelve a intentarlo sola.

### Arreglos
- Nyra ya no se queda sin espacio para leer una carpeta por un límite viejo de memoria ni por contar dos veces su índice.
- Cuando Nyra pide leer varias partes de la salida de un comando a la vez, ahora las lee todas y termina su respuesta.

## 0.9.7 · 2026-12-02

### Novedades
- Adjunta presentaciones de PowerPoint (.pptx): Nyra lee sus diapositivas y también sus colores, fuentes y diseño.
- Pídele a Nyra una presentación y la crea en el chat, con miniaturas de cada diapositiva, lista para guardar como .pptx.
- Pídele cambios a una presentación adjunta: agrega, cambia, borra o mueve diapositivas con el mismo estilo del original. Se crea una versión nueva y tu archivo queda como estaba.

### Mejoras
- Al copiar una respuesta o un documento, las tablas, listas, títulos y negritas se pegan como tales en Word, Google Docs o el correo.
- El visor de un audio ya transcrito muestra solo el reproductor.

### Arreglos
- Nyra ya no intenta abrir con código una presentación adjunta que solo tenía como texto.

## 0.9.6 · 2026-11-22

### Novedades
- Pídele a Nyra que vuelva a transcribir un audio, en el chat o con el botón que aparece al abrirlo. Las transcripciones anteriores se quedan, para que puedas compararlas.

### Mejoras
- Las transcripciones ya no se acumulan junto al audio en tu mensaje: están en la respuesta y en el panel de archivos.
- Nyra usa mucha menos memoria con audios largos y sigue respondiendo mientras hace tareas pesadas.

### Arreglos
- Al cerrar Nyra ya no se pierde qué transcripción tiene cada audio.
- Una clave privada pegada a medias ahora se oculta al pulsar «Ocultar antes de enviar».
- Una skill ya no puede perder su archivo principal si le añades otro con el mismo nombre en minúsculas.
- En Windows vuelve a salir el aviso cuando un comando usa una ruta fuera de la carpeta.
- Si escribes en japonés, chino o coreano, el Enter con el que eliges una palabra ya no envía el mensaje.
- Arreglos en el dictado, la búsqueda en internet, los cambios de archivos que propone Nyra y la importación de skills.

## 0.9.5 · 2026-11-20

### Novedades
- Graba a la vez el audio de tu equipo y tu micrófono, para tener el audio de cualquier aplicación.
- Elige en Configuración qué micrófono usa Nyra.
- Escucha los audios del chat: al abrir uno aparece un reproductor.

### Arreglos
- «Automático» ya no se desactiva solo cuando eliges un modelo en otra ventana.
- La caja de texto ya no se queda esperando la respuesta a un comando que ya terminó.
- Cuando Nyra hace clic en tu pantalla, ya no lo confunde con su propia ventana si hay otra delante.

## 0.9.4 · 2026-11-17

### Novedades
- Los instaladores ahora tienen el aspecto de Nyra, en macOS, Windows y Linux.

### Mejoras
- Nyra elige mejor entre buscar en internet, su navegador y tu pantalla. Si le pides buscar algo en Chrome, abre el navegador en vez de buscar primero.

### Arreglos
- Detener una respuesta ahora también detiene al momento lo que Nyra estaba haciendo en tu pantalla.
- Cuando Nyra usa tu teclado, ya no escribe en su propia ventana. Te pide que primero hagas clic en tu app.
- Nyra ya no se queda congelada al cambiar el idioma de la interfaz.

## 0.9.3 · 2026-11-15

### Mejoras
- En macOS, Nyra ahora conserva sus permisos de pantalla, Accesibilidad y micrófono al actualizarse. Después de esta actualización te los pedirá una última vez.

## 0.9.2 · 2026-11-15

### Novedades
- Pulsa un diagrama o un gráfico de una respuesta para verlo en grande. Acerca con la rueda o pellizcando, arrastra para moverte y haz doble clic para encajarlo.
- Los bloques de código largos muestran solo sus primeras líneas hasta que los abres, y las líneas demasiado largas para el chat se pueden ajustar.

### Mejoras
- Las respuestas se leen mejor, con títulos más claros, separadores, tachado, listas de tareas con casillas en tu color de acento y diffs que sombrean las líneas añadidas y quitadas.
- Nyra encuentra las cosas con más precisión en pantallas grandes, como las 4K, cuando usa tu ratón y tu teclado.
- El icono de macOS ahora tiene el mismo tamaño que el de las demás apps del Dock.

### Arreglos
- Los números de las notas al pie te llevan a la nota y de vuelta, y ya no aparece encima un título en otro idioma. En un PDF se numeran y van al final.
- El modelo por defecto que eliges en la bienvenida se usa al momento, también en la barra rápida, sin reiniciar Nyra.

## 0.9.1 · 2026-11-15

### Mejoras
- Un nombre de modelo largo ya no ensancha la caja de mensajes: se corta con «…» y se ve entero al pasar el ratón.

### Arreglos
- La barra rápida ya no muestra una banda gris debajo en Windows.

## 0.9.0 · 2026-11-15

### Novedades
- Primera versión pública de Nyra Bot para macOS, Windows y Linux.
- Chatea con modelos locales (Ollama y LM Studio) o en la nube (Claude, OpenAI y Gemini), y cambia de modelo en mitad de una conversación.
- Conecta una carpeta para que el modelo lea tus archivos y proponga cambios que revisas antes de aplicarlos.
- El espacio Código, con proyectos, cambios pendientes y Git.
- Búsqueda en internet con las fuentes citadas, recuerdos, skills y conexiones MCP.
- Transcripción de audio y dictado en tu equipo.
- El navegador de Nyra, y ayuda en tu pantalla con el ratón y el teclado.
- Importa tus conversaciones de Claude Code, con sus archivos.
