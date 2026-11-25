# Revisión del diseño y estado del MVP

Revisión del documento «Simulador de ventilación con extractores eólicos» (9 de noviembre de 2026) hecha al construir la primera versión. Resume qué se verificó, qué se cambió respecto al diseño y por qué, qué quedó construido y qué falta.

## Resumen

El diseño es sólido y se pudo construir casi tal cual. Sus cifras se comprobaron una por una y cuadran. La revisión dejó cuatro cambios de fondo:

1. **Las cantidades para ciudades andinas son las del caso sin viento, no las del viento medio.** Con el motor ya construido, la bodega de ejemplo (30 × 20 m, 6 renovaciones por hora) pide 38 extractores de 31" en Bogotá, no los 13 a 19 que da la curva de catálogo. El documento ya lo advertía («por debajo de 7 km/h la turbina apenas gira»); el motor lo cuantifica. Es el hallazgo comercial más importante.
2. **Faltaban dos sumideros de calor en el balance térmico.** Sin la radiación de la cubierta hacia el cielo y sin la masa del piso, el modelo daba 50 °C interiores en Bogotá. Se agregaron ambos.
3. **El esquema del recinto no podía orientarse ni manejar muros medianeros.** Se cambió `muro: "norte"` por muros A–D con un rumbo, y se agregaron los medianeros, que en ciudad son lo habitual.
4. **El costo de IA estaba subestimado.** En los modelos actuales el razonamiento siempre está activo y se cobra como salida; además reducir la foto a 2.576 px no basta para una foto 4:3.

Todo lo demás son decisiones de implementación, anotadas abajo.

## Cifras del documento comprobadas

Cada una quedó como prueba automática del núcleo (`cargo test -p yuxi-core`), de modo que si alguien cambia la física, la prueba lo delata.

| Afirmación del documento | Resultado |
| --- | --- |
| 4,6 Pa con viento de 10 km/h; 1,3 Pa de chimenea con 6,5 m y 5 °C | Coincide |
| 24 % menos densidad en Bogotá y 15 % en Medellín, frente a Barranquilla | Coincide |
| Garganta de 42 cm = 1,10 veces el área de la de 40 cm | Coincide |
| Chimenea: 750 a 1.200 m³/h en garganta de 24" con 3 a 8 °C | Coincide; el motor reproduce la ecuación con 5 % de margen |
| Entradas iguales a las gargantas dejan pasar 71 %; el doble, 89 % | Coincide; en el motor sale solo del balance, no de una regla |
| 4.200 m³ × 6 renovaciones = 25.200 m³/h | Coincide |
| Lecturas de 1,1 a 3 m/s = 780 a 2.120 m³/h en el modelo de 31" | Coincide |
| US$0,51 / 1,01 / 2,03 por proyecto con 174.000 y 16.000 tokens | La aritmética coincide; los precios siguen vigentes. La cantidad de tokens de salida es optimista (ver abajo) |
| Parches de 28 px, tope de 4.784 tokens, 3.888 tokens para 2.000 × 1.500 px | Coincide con la documentación de visión vigente |

## Cambios respecto al diseño

### Física del motor

| Tema | Diseño | Lo construido | Motivo |
| --- | --- | --- | --- |
| Caudal «sin viento» de la ficha | Punto de partida (590 m³/h) | No se usa como piso: el caudal en calma sale de la física del recinto | La ficha no dice a qué altura ni con qué diferencia de temperatura se midió. Un recinto bajo y fresco no debe recibir 590 m³/h de regalo. De noche, sin calor ni viento, el caudal es cero. |
| Viento y chimenea juntos | No lo define | Se suman como presiones: los caudales se combinan en cuadratura | Es lo que da la física de orificios y evita contar dos veces el valor en calma de la ficha |
| Arranque de la turbina | «Por debajo de 2 m/s, solo chimenea» | Transición suave entre 1,5 y 2,5 m/s | Un escalón haría saltar la recomendación en Bogotá, donde el viento a la altura del techo ronda justo ese valor |
| Sol sobre la cubierta | `G_solar` sin definir | Temperatura sol-aire con convección y radiación hacia el cielo | Solo con convección, en calma la teja «llegaba» a 100 °C |
| Masa térmica | No aparece | El piso absorbe calor de día (3,5 W/m²·K hacia la temperatura media diaria) | Un modelo estacionario sin masa sobrestima la temperatura de la tarde |
| Terreno | Abierto, suburbano, urbano | Igual, pero el valor por defecto es «urbano o industrial de construcciones bajas» | En el perfil de ASHRAE «urbano» es centro de ciudad con torres; aplicarlo a una zona industrial quita 60 % del viento |
| Cielo raso | Dos zonas conectadas | Implementado: recinto y entretecho, con rejillas o ductos | Tal como pedía el diseño |
| Altitud | Corrige la densidad | Implementado en caudal másico, empuje del viento y balance térmico | — |

Limitaciones que el reporte declara: aire bien mezclado (sin estratificación), régimen estable, coeficientes de presión promedio por fachada. **Los coeficientes de presión de la guía de la AIVC se cargaron sin tener la tabla original a la vista: el ingeniero debe verificarlos contra la fuente** antes de publicar recomendaciones. Están en `crates/yuxi-core/src/fisica.rs`.

### Modelo del recinto

| Tema | Diseño | Lo construido | Motivo |
| --- | --- | --- | --- |
| Identidad de los muros | `"muro": "norte"` | Muros A, B, C, D y el rumbo de la fachada A | Un recinto girado 30° no tiene muro «norte». El asesor asigna cada foto a su fachada en la guía de captura, así la IA no adivina la planta. |
| Muros medianeros | No aparecen | Cada muro puede ser medianero: sin aberturas ni viento | La guía pedía cuatro fachadas exteriores; en ciudad casi nunca hay cuatro |
| Tomas de la guía | Cuatro fachadas obligatorias | Cada toma puede marcarse «no aplica» | Mismo motivo |
| `pendiente_grados` | Dato del esquema | Se calcula de alero y cumbrera | Dos datos para lo mismo terminan contradiciéndose |
| Preguntas | Lista de textos | Cada pregunta dice si es crítica | El criterio «no se puede simular con preguntas críticas» necesita el dato |
| Orientación | `azimut_fachada_principal` | Se toma del rumbo que registra el teléfono al fotografiar la fachada A; si no existe, pregunta crítica | Las fotos no dan el norte |
| Formas de cubierta | No las lista | Plana, un agua, dos aguas y arco | Las de uso común en bodegas y locales |

### Reconstrucción con Claude

| Tema | Diseño | Lo construido | Motivo |
| --- | --- | --- | --- |
| Reducción de fotos | 2.576 px de lado mayor | Lado mayor **y** tope de 4.784 tokens: una foto 4:3 queda en unos 2.230 px | A 2.576 px una foto 4:3 supera el tope y la API la vuelve a reducir. Así la estimación de costo es exacta. |
| Tokens de salida | 16.000 por proyecto | La estimación usa 1.500 por foto y 12.000 en la fusión | En Opus 5.5 y Fable 5.2 el razonamiento no se puede apagar y se cobra como salida. El costo real queda registrado por llamada. |
| Parámetros de la API | — | Versión `2026-10-21`, streaming, `output_config.format`, sin `temperature` | La versión vigente rechaza los parámetros de muestreo; el streaming evita cortes en la fusión |
| Rechazos por seguridad | No aparece | `fallbacks: "default"` y manejo de `stop_reason: "refusal"` | Los modelos actuales pueden declinar una solicitud con HTTP 200 |
| Modelo por defecto | A elegir con una prueba | Claude Opus 5.5; el administrador puede cambiar a Sonnet 5.5 o Fable 5.2 | La prueba con 20 recintos de medidas conocidas sigue pendiente |
| Medidas | Las devuelve la IA | Las del asesor se imponen; la IA solo estima lo demás | Las medidas reales no deben pasar por el modelo |
| Lo que la IA no ve | `null` | Valor típico de baja confianza, resaltado, más una pregunta | Un `null` no se puede dibujar ni simular |
| Reproceso | Fase 2 | Ya conserva lo que el asesor agregó a mano y solo paga fotos nuevas | Salió casi gratis al guardar el análisis por foto |

### Arquitectura

| Tema | Diseño | Lo construido | Motivo |
| --- | --- | --- | --- |
| Base de datos | Plugin SQL de Tauri | SQLite dentro del núcleo en Rust | El plugin expone SQL al webview; así el SQL no sale del núcleo y se prueba sin interfaz |
| Clave de la API | Stronghold o llavero | Llavero del sistema (macOS y Windows) | Stronghold pide una contraseña propia; el llavero ya está cifrado por el sistema |
| PDF | Plantilla HTML convertida | Generado directamente en la interfaz | Imprimir desde el webview depende del sistema; así sale igual en Windows y macOS |
| Nivel 2 de la fase 1 | «Campo simplificado» | Flujo potencial en vóxeles, resuelto en Rust en CPU | Conserva el volumen y respeta los caudales del nivel 1. El motor en GPU con wgpu sigue en fase 2. |
| Comandos | Uno por función | Un despachador único en el núcleo | Permite probar la interfaz real en un navegador contra el núcleo real (`e2e/`) |

## Riesgos nuevos que deja la revisión

| Riesgo | Efecto | Qué hacer |
| --- | --- | --- |
| La cantidad de extractores en ciudades andinas es alta | Una propuesta honesta puede parecer cara frente a la regla de «uno cada tantos metros» | Decidir el objetivo de renovaciones con criterio de ingeniería; ofrecer la opción híbrida; priorizar la fase 0 para saber cuánto rinde de verdad la turbina con poco viento |
| El viento de reanálisis ya incluye parte de la rugosidad regional | Corregir además por terreno puede restar viento dos veces | Contrastar con anemómetro en dos o tres sitios durante la fase 0 |
| Roles sin servidor | En una aplicación local, el PIN ordena el uso pero no impide a quien tenga acceso al equipo abrir la base | Aceptable para uso interno; el control real llega con la sincronización de la fase 2 |
| HEIC en Windows | Las fotos del iPhone no se convierten | Configurar el iPhone en «Más compatible» o integrar un decodificador (pendiente) |
| Open-Meteo gratuito | Solo permite uso no comercial | Contratar el plan comercial y poner la clave en Ajustes |
| Coeficientes de presión sin verificar | Error en el reparto de presiones por fachada | Verificación del ingeniero, ya mencionada |

## Cobertura de las historias de la fase 1

Hecha: construida y verificada con pruebas. Parcial: funciona con la limitación indicada. Pendiente: no construida.

| Historia | Estado | Nota |
| --- | --- | --- |
| HU-01 Crear proyecto | Hecha | Ubicación por ciudad, coordenadas o GPS de las fotos. Sin mapa. |
| HU-02 Guía de captura | Hecha | En pantalla; falta la versión para imprimir |
| HU-03 Importar fotos | Parcial | HEIC solo en macOS |
| HU-04 Rechazar fotos borrosas | Hecha | Umbrales heurísticos; el asesor puede incluir una foto rechazada |
| HU-05 Medidas reales | Hecha | — |
| HU-06 Modelo desde las fotos | Parcial | Probada con respuestas grabadas; **falta la prueba con clave y fotos reales** |
| HU-07 Ver lo incierto | Hecha | — |
| HU-08 Editar el modelo | Hecha | Deshacer, rehacer y versiones |
| HU-09 Preguntas pendientes | Hecha | Un asistente recorre paso a paso lo que la IA no pudo ver y pide solo esos datos |
| HU-12 Clima automático | Hecha | Verificada contra Open-Meteo real; cuatro ciudades sin conexión |
| HU-13 Orientación y terreno | Hecha | Rumbo numérico, sin brújula gráfica |
| HU-14 Aberturas por escenario | Hecha | — |
| HU-15 Cargas internas | Hecha | — |
| HU-16 Objetivo por uso | Hecha | — |
| HU-17 a HU-20 Simulación | Hecha | Cada escenario se calcula en milisegundos |
| HU-21 Trazabilidad (fase 2) | Hecha | Adelantada: panel de supuestos y coeficientes |
| HU-22 Ver el aire en 3D | Hecha | Falta medir los cuadros por segundo en un portátil de gama baja |
| HU-23 Color por variable (fase 2) | Parcial | Adelantada: temperatura (azul fresco, rojo caliente) y velocidad. Falta la edad del aire. |
| HU-26 Recomendación | Hecha | — |
| HU-27 Aviso de entradas | Hecha | Propone rejillas en tramos libres de muro |
| HU-28 Base según la teja | Hecha | Catálogo de arranque con nombres genéricos |
| HU-30 Reporte en PDF | Hecha | — |
| HU-32 Curvas por modelo | Parcial | Curva de caudal contra viento; la presión se modela con el coeficiente de la garganta, no con una curva medida |
| HU-33 Calibración | Hecha | Factor por modelo a partir de lecturas de anemómetro |
| HU-34 Catálogo | Hecha | Con historial de cambios. **Sin precios: hay que cargarlos.** |
| HU-35 y HU-36 Uso y tope de IA | Hecha | — |
| HU-37 Usuarios y roles | Parcial | Control local con PIN (ver riesgos) |
| HU-38 Autorización del cliente | Hecha | Sin ella no se envían fotos |
| HU-39 Clave de la API | Hecha | Rechazo de clave inválida verificado contra la API real |
| HU-40 Trabajo sin conexión | Parcial | Todo funciona sin red salvo IA y clima; estos avisan y se reintentan a mano, sin cola automática |
| HU-41 Exportar e importar | Hecha | — |
| HU-42 Actualización automática | Pendiente | Necesita servidor de versiones y llaves de firma |

## Segunda entrega: ajustes pedidos tras la primera prueba

| Pedido | Lo construido | Límite que conviene conocer |
| --- | --- | --- |
| Color del aire por temperatura | Azul para el aire fresco y rojo para el caliente, con selector para volver a velocidad | El campo de temperatura es ilustrativo: reparte el calor donde nace y lo arrastra con el flujo, anclado a la temperatura media del nivel 1. No modela flotación. |
| Medidas de ventanas después de la generación | Asistente de datos faltantes: abre solo tras el análisis, muestra las fotos de cada abertura y pide únicamente lo que la IA no pudo estimar | — |
| Unidades de medida | Preferencia por usuario: longitud (m, ft), caudal (m³/h, CFM, L/s), temperatura (°C, °F) y viento (km/h, m/s, mph). Aplica a formularios, visor y reporte. | El catálogo y la calibración siguen en métrico, como las fichas y los instrumentos |
| Escala | Persona de 1,70 m frente a la fachada A y cotas de largo, ancho y alturas en el visor | — |
| Dirección del viento | Rosa de los vientos en la simulación, con la planta del recinto orientada; al cambiarla se vuelve a simular | — |
| Redistribuir extractores | Cuatro estrategias (cumbrera, uniforme, sobre fuentes de calor, lejos de entradas) y arrastre a mano en la planta | En las cifras, la posición solo pesa por la altura de la cubierta bajo cada extractor; lo demás se ve en el recorrido del aire |
| Extractor más fiel | Cabeza de aletas curvas solapadas, casquete, cuello y faldón, en aluminio | Modelado sin la foto de referencia, que no llegó adjunta |

## Tercera entrega: refactorización, inglés y español, marca propia

| Pedido | Lo construido | Límite que conviene conocer |
| --- | --- | --- |
| Astro + React + shadcn/ui | La interfaz es un sitio estático de Astro; cada página monta una pantalla de React sobre componentes de shadcn/ui (Radix y Tailwind CSS v4). Tema claro y oscuro. | — |
| Arquitectura para escalar, en inglés | Núcleo por capas (`domain`, `engine`, `ports`, `adapters`, `services`, `app`): puertos y adaptadores, registro de comandos con rol mínimo, estrategias de distribución, repositorios y fábrica de proveedores. Detalle en [`ARCHITECTURE.md`](ARCHITECTURE.md). | Los datos del primer prototipo (`yuxi.db`, `proyectos/`) no se migran; quedan intactos en la carpeta de datos. |
| Interfaz en inglés y español | Diccionarios tipados por pantalla; el núcleo ya no redacta textos: entrega claves con parámetros y la interfaz los escribe en el idioma y las unidades de cada usuario. El reporte se puede emitir en cualquiera de los dos idiomas. | El idioma elegido en el primer arranque fija los nombres del catálogo y del ejemplo; después cada usuario cambia el suyo. |
| Marca de la empresa en los reportes | Ajustes → Empresa y marca: nombre, NIT, contacto, lema, logo, color de acento y pie de página, con vista previa. | — |
| Clave propia o servicio administrado | El acceso a la IA es un puerto con dos modos: clave propia del cliente o servicio del proveedor con token de licencia. | El modo administrado solo arma la solicitud: **el servicio intermediario no existe todavía.** |
| Datos de clima más reales | Proveedor elegible: Open-Meteo (malla más fina; el uso comercial exige plan de pago) o NASA POWER (gratis para uso comercial, malla más gruesa). | Ambos son reanálisis: el viento local real puede diferir, por eso existe la calibración con anemómetro. |
| Coordenadas del recinto | Se pegan «latitud, longitud» o un enlace de Google Maps, o se elige el punto en un mapa; la altitud se consulta con el modelo de elevación. El clima se descarga para ese punto. | El mapa usa las teselas públicas de OpenStreetMap, que son para uso ligero; la dirección del servidor se cambia en Ajustes. |
| Atajos de teclado | Paleta de comandos (Ctrl/Cmd+K), ayuda con `?`, navegación `g p`/`g c`/`g s`, pasos `1`–`7`, deshacer y rehacer en el modelo, acción principal con Ctrl/Cmd+Enter. | — |
| Reglas de diseño para apps de ingeniería | Divulgación por etapas, vista y controles en la misma pantalla (panel redimensionable), estado de guardado siempre visible, acciones deshabilitadas con su motivo, confirmación solo en lo destructivo. | — |

Verificado en esta entrega: 148 pruebas del núcleo, con resultados numéricos idénticos a los de la versión anterior; recorrido de extremo a extremo de 17 comprobaciones contra el núcleo real con la IA simulada; la app de escritorio compilada arranca y su interfaz llega al núcleo.

## Lo que falta para ponerlo en manos de los asesores

1. Probar la reconstrucción con una clave real y fotos de dos o tres recintos de medidas conocidas.
2. Cargar precios y nombres reales de productos y bases en el catálogo.
3. Compilar y probar el instalador de Windows (`.github/workflows/installers.yml`; no se ha ejecutado).
4. Firmar los instaladores de Windows y macOS.
5. Fase 0: medir las curvas de los modelos de 24" y 31" y cargarlas; hasta entonces todo resultado sale marcado como provisional.
6. Verificar los coeficientes de presión y decidir el proveedor de clima: plan comercial de Open-Meteo o NASA POWER.
7. Si se va a vender con IA incluida: construir el servicio intermediario (medición, licencias y cobro).
8. Revisar a ojo la ventana de la app instalada en Windows y macOS: las pruebas automáticas corren en un navegador.

Las preguntas abiertas del documento de diseño siguen abiertas; ninguna bloqueó la construcción.
