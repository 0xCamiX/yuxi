# Simulador de ventilación con extractores eólicos

Nov 9, 2026 · @Juan Camilo Gallego Riveros

## Resumen

El producto es viable si la reconstrucción 3D se hace como un modelo paramétrico editable, no como una copia fotográfica exacta del recinto. Claude lee las fotos y devuelve la geometría estructurada (dimensiones, techo, aberturas); un generador la convierte en 3D y el usuario la corrige antes de simular.

Decisiones propuestas:

- **Plataforma:** aplicación de escritorio hecha con Tauri, con núcleo en Rust e interfaz web, para uso interno de los funcionarios de la empresa en Colombia.
- **Reconstrucción:** fotos + 2 o 3 medidas reales → JSON validado por esquema → modelo 3D paramétrico. Las fotos solas no dan escala métrica confiable.
- **Simulación en dos niveles:** un cálculo de red de flujo, rápido y defendible, produce los números; una simulación de fluido en la GPU del equipo muestra el recorrido del aire.
- **Curvas propias:** los modelos de 24" y 31" en aluminio, con gargantas de 42 y 50 cm, no tienen curva medida. Medirlas es el primer entregable; hasta entonces el motor usa valores provisionales, marcados como tales.
- **Viento de Colombia:** en Bogotá, Medellín y Cali el viento medio mensual no pasa de 8 km/h. Allí domina el efecto chimenea y el motor debe ser preciso en calma.
- **Costo de IA por proyecto:** entre US$0,5 y US$2 con 20 fotos, según el modelo de Claude (estimación propia, ver Arquitectura).

Confirmado por la empresa el 9 de noviembre de 2026: uso principal en Colombia, usuarios internos, aplicación de escritorio en Tauri para Windows y macOS, y teja de fibrocemento tipo Eternit entre los techos que debe admitir.

## Cómo funcionan los extractores eólicos

Un extractor eólico saca aire por dos fuerzas a la vez: el viento que hace girar la turbina y el aire caliente que sube por sí solo.

- **Succión por viento.** El viento empuja las aletas y hace girar la turbina; el giro crea presión negativa en la garganta y aspira el aire interior ([Lai, 2003](https://www.aivc.org/node/28518)).
- **Efecto chimenea.** El aire interior más caliente pesa menos, sube y sale por la garganta aunque no haya viento. El caudal crece con la altura entre entrada y salida y con la diferencia de temperatura ([efecto chimenea](https://en.wikipedia.org/wiki/Stack_effect)).
- **Reposición.** Todo el aire que sale debe entrar por ventanas, puertas o rejillas. Si las entradas son pequeñas, ellas limitan el caudal, no el extractor.

&#91;embedded content: corte de una bodega · viento, efecto chimenea y entradas de aire\]

El caudal depende de las tres cosas a la vez: sin viento trabaja solo el efecto chimenea, y sin entradas suficientes no hay aire que extraer.

### Ecuaciones base

Caudal por efecto chimenea, con coeficiente de descarga entre 0,65 y 0,70:

```latex
Q = C_d \, A \, \sqrt{2 \, g \, h \, \frac{T_i - T_o}{T_i}}
```

Presión de viento sobre una abertura y caudal que produce ([AIVC](https://www.aivc.org/sites/default/files/airbase_3534.pdf)):

```latex
\Delta p = C_p \, \tfrac{1}{2} \, \rho \, V^2 \qquad Q = C_d \, A \, \sqrt{\frac{2 \, \Delta p}{\rho}}
```

Renovaciones de aire por hora (ACH):

```latex
ACH = \frac{Q_{total} \; [m^3/h]}{V_{recinto} \; [m^3]}
```

Q es el caudal, A el área libre de la abertura, h la altura entre entrada y salida, T las temperaturas interior y exterior en kelvin, V la velocidad del viento y Cp el coeficiente de presión de cada fachada.

Las presiones que mueven el aire son de pocos pascales: unos 4,6 Pa con viento de 10 km/h y cerca de 1,3 Pa por efecto chimenea con 6,5 m de altura y 5 °C de diferencia (cálculo propio). Por eso un anjeo, una ventana cerrada o un cuello largo cambian mucho el resultado.

### Qué dicen las mediciones

| Hallazgo | Consecuencia para el simulador | Fuente |
| --- | --- | --- |
| La turbina empieza a girar con viento superior a 2 m/s (7 km/h) | Por debajo de ese umbral se modela solo el efecto chimenea | [REHVA Journal](https://www.rehva.eu/rehva-journal/chapter/integration-of-domestic-ventilation-systems-with-vertical-axis-wind-turbine-ventilation-technology) |
| Con poco viento las aletas pueden estorbar el paso y extraer menos que un ducto abierto | No asumir que la turbina siempre mejora un hueco abierto | [Estudio de ventilador híbrido, 2009](https://www.journals-sathyabama.com/archives/dmt/IJODAM-Int-Journal-July-2009-1.pdf) |
| El caudal y las revoluciones de cuatro modelos comerciales se midieron a distintas velocidades de viento | Cada modelo necesita su propia curva | [Khan et al., 2008](https://ideas.repec.org/a/eee/renene/v33y2008i11p2441-2447.html) |
| En aplicaciones residenciales la relación con el viento resultó débil y la resistencia al flujo, alta | Incluir las pérdidas del cuello y del ducto | [Jiang et al., 2025](https://ideas.repec.org/a/eee/energy/v333y2025ics0360544225027975.html) |
| Un ventilador interno ayuda con viento bajo, no con viento alto | Ofrecer la opción híbrida en zonas de calma | [Lai, 2006](https://www.aivc.org/node/30748) |

### Caudales de catálogo

Los catálogos publican el caudal como una recta que crece con el viento. Valores en m³/h de dos fichas públicas ([Salvador Escoda](https://wrs01.salvadorescoda.com/DocTec/10067086.pdf) para 6" a 20", [ECCO](https://documentacion.generadordeprecios.info/documentaciontecnica/ecco/ecco_basica_24p_ft.pdf) para 24"):

| Modelo | Garganta (mm) | Sin viento | 10 km/h | 20 km/h | Velocidad en garganta a 20 km/h (m/s) |
| --- | --- | --- | --- | --- | --- |
| 6" | 150 | 105 | 284 | 503 | 7,9 |
| 10" | 250 | 270 | 608 | 1.075 | 6,1 |
| 14" | 350 | 344 | 1.191 | 2.106 | 6,1 |
| 16" | 400 | 394 | 1.555 | 2.751 | 6,1 |
| 20" | 500 | 590 | 2.430 | 4.299 | 6,1 |
| 24" | 600 | 695 | 2.842 | 4.800 | 4,7 |

La última columna es un cálculo propio (caudal dividido por el área de la garganta). Un viento de 20 km/h equivale a 5,6 m/s, así que varias filas suponen aire saliendo más rápido que el viento que mueve la turbina. Las fichas aclaran que los valores son aproximados; conviene tratarlos como techo y no como promesa.

Los modelos propios son de aluminio y no tienen curva medida. Por diámetro de garganta, el de 31" (50 cm) equivale al de 20" de la tabla, y el de 24" (42 cm) queda apenas por encima del de 16". Valores provisionales de partida, en m³/h:

| Modelo propio | Garganta | Ficha de referencia | Sin viento | 5 km/h | 10 km/h | 20 km/h |
| --- | --- | --- | --- | --- | --- | --- |
| 31" | 50 cm | 20" (garganta de 500 mm) | 590 | 1.496 | 2.430 | 4.299 |
| 24" | 42 cm | 16" (400 mm), escalada 1,10 veces por área | 434 | 1.056 | 1.714 | 3.033 |

Asumí que la garganta de 50 cm es la del modelo de 31" y la de 42 cm la del de 24". Son cifras de fichas ajenas: sirven para arrancar y se reemplazan con las mediciones de la fase 0.

### Renovaciones recomendadas por uso

Rangos de la norma DIN 1946 según la guía de [Casals](https://casals.com/es/herramientas-de-ventilacion/calculos-de-ventilacion/renovacion-de-aire-en-locales-tipicos) ([tabla completa en PDF](https://www.casals.com/assets/uploads/editor/file/renovacion_de_aire_en_locales_tipicos_casals.pdf)):

| Tipo de recinto | Renovaciones por hora |
| --- | --- |
| Habitaciones residenciales | 3 a 8 |
| Oficinas | 4 a 8 |
| Talleres de montaje | 4 a 8 |
| Almacenes | 5 a 10 |
| Fundiciones | 8 a 15 |
| Cocinas residenciales | 10 a 15 |
| Talleres con alteración pronunciada del aire | 10 a 20 |
| Talleres de soldadura | 20 a 30 |

Como referencia colombiana para caudales por ocupación existe la NTC 5183 de ICONTEC, «Ventilación para una calidad aceptable del aire en espacios interiores» ([cita de la edición de 2003](https://repositorio.unal.edu.co/items/efdb05c3-10c4-4461-af82-613f130a1214/full)). Conviene que el ingeniero confirme la edición vigente antes de fijar los objetivos por defecto.

## Enfoque del producto

Cada proyecto recorre siete pasos, de las fotos al reporte, con una revisión humana antes de simular.

1. El asesor crea el proyecto y importa las fotos tomadas en la visita, siguiendo una guía de captura.
2. Claude analiza las fotos y devuelve el modelo del recinto en JSON.
3. El sistema genera el 3D y marca lo incierto; el asesor confirma medidas y aberturas.
4. Se cargan el clima y los parámetros según la ubicación.
5. El motor calcula caudales, renovaciones por hora y temperatura en cada escenario.
6. El visor muestra el recorrido del aire con y sin extractores.
7. El sistema recomienda cantidad, modelo y ubicación, y genera el reporte.

### Qué es realista obtener de las fotos

| Aspecto | Qué esperar | Cómo lo resuelve el diseño |
| --- | --- | --- |
| Forma general, tipo y material de techo, ventanas y puertas visibles | Fiable con buenas fotos | Extracción directa por Claude |
| Dimensiones en metros | Aproximadas: la [documentación de visión](https://platform.claude.com/docs/en/build-with-claude/vision) advierte que coordenadas y localización son aproximadas | 2 o 3 medidas obligatorias y referencias de escala (puerta, teja) |
| Conteo de muchos elementos pequeños | Aproximado, según la misma documentación | Confirmación del asesor |
| Zonas no fotografiadas | Desconocidas | Lista de preguntas pendientes; el sistema nunca las inventa |
| Copia 3D fotorrealista | Fuera del alcance de un modelo de lenguaje | Fase posterior con reconstrucción multivista o LiDAR |

## Reconstrucción 3D desde fotos con la API de Claude

Claude no produce una malla 3D: produce la descripción estructurada del recinto, y un generador determinista construye la geometría. Así cada dato es editable y la simulación recibe superficies limpias.

### Guía de captura mínima por proyecto

- 4 fachadas exteriores, una por lado.
- 4 esquinas interiores, con el techo dentro del encuadre.
- Techo por dentro (estructura y cumbrera) y por fuera si es accesible.
- Una foto por cada ventana, puerta, portón o rejilla.
- Fuentes de calor o humedad: máquinas, hornos, cocinas.
- 2 o 3 medidas reales: largo, ancho y altura al alero.

Las fotos se toman con el celular durante la visita y se importan después en el computador. La aplicación comprueba que la lista esté completa antes de gastar créditos.

### Pasos del proceso

1. **Preproceso.** Corregir la orientación, leer el GPS del EXIF y reducir cada foto a 2.576 px de lado mayor, el máximo del nivel de alta resolución. Descartar fotos borrosas antes de gastar créditos.
2. **Análisis por foto.** Una llamada por foto clasifica la vista (fachada, interior, techo) y lista los elementos visibles con su confianza.
3. **Fusión.** Una llamada con todas las fotos, los análisis previos y las medidas del asesor devuelve un único modelo del recinto.
4. **Salida estructurada.** La respuesta se fuerza con `output_config.format` de tipo `json_schema`, que garantiza JSON válido según el esquema ([salidas estructuradas](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)).
5. **Validación geométrica.** Reglas deterministas: aberturas dentro de su muro, áreas positivas, volumen coherente con las medidas.
6. **Revisión humana.** El editor 3D resalta lo de baja confianza y muestra las preguntas pendientes.
7. **Generación de la malla.** Muros, cubierta y aberturas se extruyen y luego se convierten en vóxeles para la simulación.

Límites de la API que condicionan el diseño, según la [documentación de visión](https://platform.claude.com/docs/en/build-with-claude/vision): cada imagen se cobra por parches de 28 × 28 px, con tope de 4.784 tokens por imagen en alta resolución. Una solicitud admite 100 imágenes o más, pero con más de 20 aplica un límite de tamaño más estricto por imagen.

### Esquema del modelo del recinto (resumido)

```json
{
  "recinto": {
    "uso": "bodega",
    "largo_m": 30, "ancho_m": 20,
    "altura_alero_m": 6, "altura_cumbrera_m": 8,
    "azimut_fachada_principal": 90
  },
  "cubierta": {
    "forma": "dos_aguas", "pendiente_grados": 11,
    "material": "fibrocemento", "color": "gris",
    "cielo_raso": false
  },
  "aberturas": [{
    "id": "V1", "tipo": "ventana", "muro": "norte",
    "ancho_m": 1.5, "alto_m": 1.2, "antepecho_m": 1.1,
    "fraccion_abrible": 0.5,
    "confianza": 0.7, "fotos": ["IMG_004"]
  }],
  "fuentes_calor": [{ "descripcion": "horno", "potencia_kw": null }],
  "ventilacion_existente": [],
  "preguntas": ["¿La ventana V3 se puede abrir?"]
}
```

Reglas del prompt: medir solo contra referencias conocidas, devolver `null` cuando algo no se ve, adjuntar confianza y fotos de respaldo a cada dato, y nunca completar lo no fotografiado.

### Rutas de mayor precisión para fases posteriores

| Ruta | Qué aporta | Limitación |
| --- | --- | --- |
| [VGGT](https://arxiv.org/html/2503.11651v1) | Poses de cámara, mapas de profundidad y nube de puntos a partir de una, pocas o cientos de fotos | Su salida no trae escala métrica ([S-MUSt3R](https://arxiv.org/html/2602.04517v1)); requiere GPU en servidor |
| [MapAnything](https://arxiv.org/pdf/2509.13414) | Reconstrucción multivista con escala métrica en una sola pasada | Modelo de investigación; requiere GPU y validación propia |
| LiDAR del iPhone o iPad Pro | Medidas reales de muros y aberturas | Alcance corto: útil en casas, no en bodegas altas |

En esas rutas Claude sigue cumpliendo su papel: clasificar materiales, identificar aberturas y generar las preguntas, ahora sobre una geometría ya medida.

## Parámetros de la simulación

Todo parámetro tiene un valor inicial automático y queda editable; el reporte registra cuáles cambió el asesor.

| Grupo | Parámetros | Origen del valor inicial |
| --- | --- | --- |
| Ubicación | Latitud, longitud, altitud, tipo de terreno (abierto, suburbano, urbano), obstáculos vecinos, orientación del recinto | GPS de las fotos, mapa, asesor |
| Clima | Velocidad y dirección del viento por hora, temperatura exterior, humedad, radiación solar | API de clima por coordenada |
| Geometría | Largo, ancho, altura al alero y a la cumbrera, volumen, divisiones internas, mezanines | Reconstrucción y medidas |
| Cubierta | Forma, pendiente, material (fibrocemento, zinc, PVC, termoacústica, policarbonato, barro, losa), color, aislamiento, cielo raso | Reconstrucción |
| Aberturas | Tipo, muro, posición, ancho, alto, antepecho, fracción abrible, anjeo o reja, estado en cada escenario | Reconstrucción y asesor |
| Cargas internas | Personas, equipos (kW), hornos, iluminación, fuentes de humedad u olores | Asesor, con valores típicos |
| Uso y objetivo | Tipo de recinto, renovaciones por hora objetivo, temperatura máxima deseada | Tabla por uso |
| Extractores | Modelo, diámetro de garganta, cantidad, posición, altura del cuello, curva de desempeño | Catálogo |
| Escenarios | Calma, viento medio y viento alto; día y noche; mes del año | Generados del clima local |

Tres parámetros pesan más de lo que parece:

- **Altitud.** En Bogotá, a 2.600 m, el aire tiene cerca de 24 % menos densidad que en Barranquilla; en Medellín, 15 % menos (cálculo propio). Cada metro cúbico extraído retira menos calor y el viento empuja con menos presión.
- **Cielo raso.** Si existe, el extractor solo ventila el entretecho, salvo que haya rejillas o un ducto. El motor lo trata como dos zonas conectadas.
- **Clima.** [Open-Meteo](https://open-meteo.com/en/docs/historical-weather-api) entrega viento y temperatura históricos por coordenada, pero sobre una [malla de unos 30 km](https://openmeteo.substack.com/i/64601201/how-data-are-stored-and-made-available-through-api) y su nivel gratuito es para uso no comercial. El viento real del sitio puede diferir, así que debe poder corregirse a mano. Como contraste sirve el [Atlas de Viento de Colombia](https://www1.upme.gov.co/Hemeroteca/Impresos/Atlas_de_viento_2006/Capitulo1.pdf) del IDEAM y la UPME, que mapea el viento en superficie a 10 m.

### Viento en Colombia

Promedio mensual de la velocidad del viento a 10 m de altura, según [Weather Spark](https://es.weatherspark.com/countries/CO); la columna en m/s es conversión propia:

| Ciudad | Mes más calmado (km/h) | Mes más ventoso (km/h) | Rango en m/s |
| --- | --- | --- | --- |
| Bogotá | 4,3 | 7,8 | 1,2 a 2,2 |
| Medellín | 2,4 | 3,1 | 0,7 a 0,9 |
| Cali | 4,2 | 6,3 | 1,2 a 1,8 |
| Barranquilla | 11,6 | 24,0 | 3,2 a 6,7 |

En las tres ciudades andinas el promedio queda en torno a los 2 m/s con que la turbina empieza a girar, o por debajo. Allí el extractor trabaja casi siempre por efecto chimenea, y dimensionar con el caudal de catálogo a 10 km/h sobrestima el resultado. En la costa Caribe el viento sí es el motor principal; el Atlas registra 5 m/s o más todo el año en La Guajira.

Son promedios y el viento cambia a lo largo del día, así que el motor debe usar la distribución por hora y no un solo valor.

## Motor de simulación

El motor separa los números de la animación: el nivel 1 calcula cuánto aire se renueva y el nivel 2 muestra por dónde pasa.

| Nivel | Qué entrega | Método | Dónde corre | Para qué se usa |
| --- | --- | --- | --- | --- |
| 1. Red de flujo | Caudal por abertura y por extractor, ACH, temperatura interior media | Balance de masa y energía por zonas | Núcleo en Rust, en milisegundos | Cifras del reporte y recomendaciones |
| 2. Campo de flujo visual | Velocidad y temperatura por celda, trayectorias, zonas muertas | Fluido incompresible con flotación sobre vóxeles en GPU | GPU del equipo, con wgpu desde Rust | Animación y mapas |
| 3. CFD de validación | Campo detallado con turbulencia | OpenFOAM en servidor | Bajo demanda | Calibrar el nivel 1 y proyectos grandes |

### Nivel 1: red de flujo

1. Llevar el viento meteorológico, medido a 10 m, a la altura del techo según el terreno.
2. Asignar a cada abertura su presión de viento, con el coeficiente Cp de su fachada, y su presión por altura.
3. Modelar cada extractor como una salida con su curva: caudal según viento y presión disponible, menos las pérdidas del cuello.
4. Hallar la presión interior que hace que lo que entra iguale lo que sale.
5. Hallar la temperatura interior con las ganancias de calor (sol sobre la cubierta, personas, equipos) y repetir hasta converger.
6. Entregar caudales, ACH, minutos por renovación y temperatura para cada escenario.

Presión sobre la abertura j, a la altura z, con p\_i como presión interior:

```latex
\Delta p_j = C_{p,j} \, \tfrac{1}{2} \rho V^2 \; - \; \rho \, g \, z_j \, \frac{T_i - T_o}{T_i} \; - \; p_i
```

Balance de masa que se resuelve para p\_i:

```latex
\sum_j C_{d,j} A_j \, \mathrm{sgn}(\Delta p_j) \sqrt{\frac{2 \, |\Delta p_j|}{\rho}} \; - \; \sum_k Q_{ext,k}(V, \Delta p_k) = 0
```

Balance de energía que se resuelve para T\_i:

```latex
\rho \, c_p \, Q_{total} \, (T_i - T_o) + U A \, (T_i - T_o) = G_{solar} + G_{internas}
```

Como comprobación, la ecuación de chimenea da entre 750 y 1.200 m³/h para una garganta de 24" con 6,5 m de altura y de 3 a 8 °C de diferencia (cálculo propio). Es el mismo orden que los 695 m³/h sin viento de la ficha de ese tamaño.

Con las gargantas propias, la misma cuenta da de 370 a 590 m³/h para el modelo de 24" y de 520 a 840 m³/h para el de 31". Es el caudal esperable sin viento, antes de calibrar.

### Nivel 2: visualización del recorrido del aire

- **Malla.** El modelo se convierte en vóxeles de 10 a 25 cm en viviendas y de 25 a 50 cm en bodegas. Una bodega de 30 × 20 × 8 m a 25 cm son unas 300.000 celdas.
- **Condiciones de borde.** Las ventanas inyectan y los extractores retiran exactamente los caudales del nivel 1. Las fuentes de calor son celdas calientes.
- **Solver.** Fluido estable con flotación o lattice Boltzmann, escrito en shaders WGSL y ejecutado desde Rust con wgpu hasta llegar a régimen estable. Sin GPU compatible corre en CPU, con menor resolución.
- **Entrega a la interfaz.** El campo de velocidad y temperatura se pasa una sola vez al webview, que anima las partículas con Three.js. Cambiar un parámetro vuelve a resolver el campo.
- **Vistas.** Partículas trazadoras coloreadas por temperatura o velocidad, líneas de corriente, cortes, mapa de edad del aire y comparación antes y después.

El nivel 2 es ilustrativo: sus caudales los fija el nivel 1 y no reemplaza un CFD certificado. El reporte debe decirlo de forma explícita.

El cálculo va en Rust y no en el webview por una razón práctica. Tauri usa el [webview de cada sistema](https://v2.tauri.app/reference/webview-versions/): WebView2, basado en Chromium, en Windows; WKWebView en macOS; WebKitGTK en Linux. WebGPU existe en Chromium desde la versión 113, pero en Safari solo [desde macOS 26](https://web.dev/blog/webgpu-supported-major-browsers); con wgpu el motor no depende de eso.

### Calibración

Cada modelo del catálogo necesita una curva medida de caudal contra viento y contra presión. Antes de publicar recomendaciones conviene contrastar el nivel 1 con mediciones de anemómetro y humo trazador en instalaciones reales, y guardar el factor de corrección por modelo.

## Recomendaciones y reporte

La recomendación sale de simular, no de una regla fija de extractores por metro cuadrado: el sistema prueba combinaciones hasta cumplir el objetivo en el clima del sitio.

1. Calcular el caudal requerido: volumen del recinto por renovaciones objetivo.
2. Para los modelos de 24" y de 31", simular con una cantidad creciente hasta cumplir en el escenario de diseño, que es el viento medio local y no el máximo.
3. Verificar las entradas de aire. Si el área de entrada iguala la suma de gargantas, pasa 71 % del caudal sin restricción; con el doble, 89 % (cálculo propio, orificios en serie). Si falta área, recomendar rejillas.
4. Ubicar los extractores cerca de la cumbrera, repartidos a lo largo, sobre las fuentes de calor y lejos de las entradas para evitar cortocircuitos de aire.
5. Presentar al menos dos alternativas con su costo, su ACH en calma y su ACH con viento medio.

### Ejemplo: por qué importa el clima local

Bodega de 20 × 30 m y 7 m de altura media: 4.200 m³. Con 6 renovaciones por hora se requieren 25.200 m³/h. Con los valores provisionales de cada modelo propio:

| Viento | 31": caudal por unidad (m³/h) | 31": unidades | 24": caudal por unidad (m³/h) | 24": unidades |
| --- | --- | --- | --- | --- |
| Sin viento | 590 | 43 | 434 | 59 |
| 5 km/h | 1.496 | 17 | 1.056 | 24 |
| 10 km/h | 2.430 | 11 | 1.714 | 15 |
| 20 km/h | 4.299 | 6 | 3.033 | 9 |

La cantidad cambia unas siete veces entre calma y 20 km/h. Una cotización hecha con el viento equivocado queda corta o sobrada.

Con el viento medio de cada ciudad, el modelo de 31" pide de 22 a 25 unidades en Medellín, de 13 a 19 en Bogotá y Cali, y de 6 a 10 en Barranquilla (cálculo propio). Son cifras sin calibrar: por debajo de 7 km/h la turbina apenas gira y el valor de ficha es el menos confiable.

### Contenido del reporte

- Datos del recinto, fotos usadas y supuestos confirmados por el asesor.
- ACH y temperatura actuales frente a la propuesta, en cada escenario.
- Imágenes del flujo antes y después, y mapa de zonas muertas.
- Lista de extractores, posición en la cubierta y base según el tipo de teja.
- Entradas de aire adicionales, si hacen falta.
- Advertencias: nivel de confianza del modelo, datos sin confirmar y carácter ilustrativo de la animación.
- Cotización.

## Arquitectura técnica

La aplicación es de escritorio y se construye con Tauri 2: la interfaz es web, y el cálculo, el almacenamiento y las llamadas a Claude viven en un núcleo en Rust. Funciona sin conexión salvo en dos momentos: la reconstrucción con Claude y la descarga del clima.

&#91;embedded content: arquitectura · interfaz web y núcleo en Rust dentro de Tauri\]

Las fotos salen del equipo una sola vez, hacia la API de Claude; todo lo demás se calcula y se guarda en el computador del funcionario.

| Componente | Responsabilidad | Tecnología sugerida |
| --- | --- | --- |
| Interfaz | Importación de fotos, formularios, editor 3D, visor de partículas | TypeScript con React o Svelte, y Three.js, dentro del webview de Tauri |
| Núcleo | Comandos que usa la interfaz y cola de trabajos largos | Rust con Tauri 2 |
| Reconstrucción | Preproceso de fotos, llamadas a Claude, validación geométrica, versiones del modelo | Rust, con HTTPS directo a la API de Claude y salidas estructuradas |
| Motor nivel 1 | Red de flujo y balance térmico | Librería en Rust puro, con pruebas contra casos medidos |
| Motor nivel 2 | Campo de flujo sobre vóxeles | Rust con wgpu y shaders WGSL; respaldo en CPU |
| Datos locales | Proyectos, catálogo, curvas, uso de API | SQLite con el [plugin SQL oficial](https://v2.tauri.app/plugin/) y una carpeta por proyecto para las fotos |
| Clima | Viento y temperatura por coordenada, guardados para uso sin conexión | Open-Meteo con plan comercial; Atlas del IDEAM como contraste |
| Secretos | Clave de la API de Claude | Plugin Stronghold, la base cifrada oficial de Tauri, o el llavero del sistema |
| Reportes | PDF con resultados e imágenes | Plantilla HTML convertida a PDF |
| Distribución | Instalador y versiones nuevas | Instaladores de Tauri y su plugin oficial de actualización |

La clave de la API de Claude se guarda cifrada en cada equipo y conviene que pertenezca a un workspace exclusivo de la Consola de Claude, donde se fija un [tope de gasto mensual](https://platform.claude.com/docs/en/manage-claude/workspaces). Si más adelante se quiere sacar la clave de los equipos, basta un servidor intermedio pequeño que la custodie.

La aplicación se publica para Windows y macOS desde el mismo código. En Windows el webview se actualiza solo; en macOS depende de la versión del sistema, otra razón para dejar el cálculo en Rust. Conviene firmar los dos instaladores: sin firma, ambos sistemas muestran advertencias al instalar. Los plugins oficiales de Tauri 2 también cubren iOS y Android, lo que deja abierta una app de captura en campo que reutilice el núcleo.

En la primera versión cada proyecto se comparte exportándolo como un archivo. La sincronización entre equipos queda para la fase 2.

### Modelo de datos

| Entidad | Contenido principal |
| --- | --- |
| Organización y Usuario | Empresa, rol (asesor, ingeniero, administrador) |
| Cliente | Datos de contacto |
| Proyecto | Ubicación, uso del recinto, estado |
| Foto | Archivo, EXIF, análisis de la IA |
| Modelo del recinto | JSON versionado, con origen de cada dato (IA o asesor) |
| Escenario | Clima y estado de las aberturas |
| Simulación | Entradas, resultados, versión del motor |
| Propuesta | Extractores, posiciones, costo |
| Reporte | PDF y enlace |
| Modelo de extractor | Curva de desempeño, precio, bases compatibles |
| Uso de API | Modelo de Claude, tokens de entrada y salida, costo |

### Costo de la API de Claude por proyecto

Estimación propia con 20 fotos de 2.000 × 1.500 px (3.888 tokens cada una según la [tabla de visión](https://platform.claude.com/docs/en/build-with-claude/vision)), enviadas en dos pasadas: unos 174.000 tokens de entrada y 16.000 de salida. Precios de la [página oficial](https://platform.claude.com/docs/en/about-claude/pricing):

| Modelo | Entrada / salida (US$ por millón de tokens) | Costo por proyecto (US$) |
| --- | --- | --- |
| Claude Sonnet 5.5 | 2 / 10 | 0,51 |
| Claude Opus 5.5 | 4 / 20 | 1,01 |
| Claude Fable 5.2 | 8 / 40 | 2,03 |

Formas de bajar el costo: la Batch API descuenta 50 % si el análisis puede esperar, y reducir las fotos a unos 1.500 px baja el caso de Sonnet 5.5 a cerca de US$0,32, con menos detalle. Conviene elegir el modelo con una prueba sobre 20 recintos de medidas conocidas, comparando el error en dimensiones y en conteo de aberturas.

### Créditos por proyecto

- Cada llamada registra modelo, tokens y costo real contra el proyecto, en la base local.
- Antes de analizar se muestra una estimación; un tope por proyecto bloquea los excesos.
- El análisis por foto se guarda: al agregar fotos solo se pagan las nuevas y la fusión.
- El tope mensual del workspace actúa como límite global, por encima de los topes de la aplicación.

## Historias de usuario

Son 42 historias en 9 épicas, para tres roles, todos funcionarios de la empresa: asesor (quien visita y cotiza), ingeniero y administrador. El cliente final no usa la aplicación: ve la simulación en pantalla y recibe el reporte. La columna Fase indica en qué entrega entra cada historia.

### Épica 1: proyecto y captura

| ID | Historia | Criterios de aceptación | Fase |
| --- | --- | --- | --- |
| HU-01 | Como asesor, quiero crear un proyecto con cliente, dirección y tipo de recinto para organizar cada visita. | Funciona sin conexión. Ubicación por mapa, dirección o GPS de las fotos. Tipo de recinto obligatorio. | 1 |
| HU-02 | Como asesor, quiero una guía de captura paso a paso para no olvidar fotos necesarias. | Lista de tomas para imprimir o ver en el celular. Al importar, cada foto se asigna a su toma. Avisa si falta una fachada o el techo. | 1 |
| HU-03 | Como asesor, quiero importar las fotos desde una carpeta, una memoria USB o arrastrándolas para alimentar la reconstrucción. | Acepta JPEG, PNG y WebP, y convierte a JPEG las fotos HEIC del iPhone. Hasta 40 fotos. Copia las fotos a la carpeta del proyecto. | 1 |
| HU-04 | Como asesor, quiero que se rechacen fotos borrosas u oscuras para no gastar créditos en vano. | Control de nitidez y exposición antes de enviar a la IA. El mensaje indica la causa. | 1 |
| HU-05 | Como asesor, quiero registrar 2 o 3 medidas reales para dar escala al modelo. | Largo, ancho y altura al alero obligatorios, en metros. Acepta la medida de un elemento de referencia. | 1 |

### Épica 2: reconstrucción 3D

| ID | Historia | Criterios de aceptación | Fase |
| --- | --- | --- | --- |
| HU-06 | Como asesor, quiero que la IA genere el modelo del recinto desde las fotos para no dibujarlo a mano. | Devuelve JSON válido según el esquema. Muestra el avance. Termina en menos de 3 minutos con 20 fotos. | 1 |
| HU-07 | Como asesor, quiero ver el modelo 3D con lo incierto resaltado para saber qué revisar. | Elementos con confianza menor a 0,6 en color de alerta. Cada elemento enlaza a sus fotos. | 1 |
| HU-08 | Como asesor, quiero editar dimensiones, techo y aberturas para corregir el modelo. | El 3D se actualiza al instante. Deshacer y rehacer. Cada versión queda guardada. | 1 |
| HU-09 | Como asesor, quiero responder las preguntas pendientes de la IA para completar lo que no se ve. | Lista de preguntas. No se puede simular con preguntas críticas abiertas. | 1 |
| HU-10 | Como asesor, quiero agregar fotos y reprocesar solo lo nuevo para mejorar el modelo sin pagar todo otra vez. | Solo se analizan las fotos nuevas. Se conservan las ediciones manuales. | 2 |
| HU-11 | Como ingeniero, quiero importar un escaneo LiDAR o una nube de puntos para proyectos que exigen más precisión. | Importa USDZ o PLY. Ajusta muros y aberturas al escaneo. | 3 |

### Épica 3: parámetros y clima

| ID | Historia | Criterios de aceptación | Fase |
| --- | --- | --- | --- |
| HU-12 | Como asesor, quiero que el clima se cargue solo según la ubicación para no buscar datos. | Viento y temperatura por hora y mes. Muestra fuente y fecha. Queda guardado para uso sin conexión. Valores editables. | 1 |
| HU-13 | Como asesor, quiero indicar la orientación del recinto y los obstáculos vecinos para aplicar bien el viento. | Brújula o mapa para el azimut. Selector de terreno: abierto, suburbano, urbano. | 1 |
| HU-14 | Como asesor, quiero definir qué ventanas y puertas están abiertas en cada escenario para simular el uso real. | Estado por abertura y escenario. Fracción abrible y anjeo configurables. | 1 |
| HU-15 | Como asesor, quiero registrar personas, máquinas y fuentes de calor para estimar la temperatura interior. | Lista de cargas típicas. Potencia editable. Posición en planta. | 1 |
| HU-16 | Como asesor, quiero elegir el uso del recinto para obtener las renovaciones por hora objetivo. | Rango recomendado por uso. Valor objetivo editable y explicado en el reporte. | 1 |

### Épica 4: simulación

| ID | Historia | Criterios de aceptación | Fase |
| --- | --- | --- | --- |
| HU-17 | Como asesor, quiero simular la situación actual para mostrar el problema al cliente. | Entrega ACH, caudal por abertura y temperatura por escenario en menos de 5 segundos. | 1 |
| HU-18 | Como asesor, quiero simular con extractores para comparar antes y después. | Misma geometría y clima. Tabla comparativa de ACH y temperatura. | 1 |
| HU-19 | Como asesor, quiero cambiar un parámetro y ver el resultado actualizado para explorar opciones con el cliente. | El nivel 1 se recalcula al instante. El visor reinicia con los nuevos caudales. | 1 |
| HU-20 | Como ingeniero, quiero escenarios de calma, viento medio y viento alto para conocer el peor caso. | Tres escenarios por defecto generados del clima local. Se pueden agregar otros. | 1 |
| HU-21 | Como ingeniero, quiero ver supuestos y ecuaciones de cada resultado para poder defenderlo. | Panel de trazabilidad con entradas, coeficientes y versión del motor. | 2 |

### Épica 5: visualización del flujo

| ID | Historia | Criterios de aceptación | Fase |
| --- | --- | --- | --- |
| HU-22 | Como asesor, quiero mostrarle al cliente el aire moviéndose dentro de su recinto en 3D para que entienda la propuesta. | Partículas desde las entradas hasta los extractores. Rotar, acercar y cortar el modelo. 30 cuadros por segundo en un portátil con gráficos integrados. | 1 |
| HU-23 | Como asesor, quiero colorear por temperatura, velocidad o edad del aire para señalar zonas muertas. | Selector de variable con leyenda y unidades. Zonas de aire estancado resaltadas. | 2 |
| HU-24 | Como asesor, quiero una vista dividida de antes y después para mostrar el efecto de los extractores. | Dos visores sincronizados o un deslizador. | 2 |
| HU-25 | Como asesor, quiero exportar un video corto o imágenes para enviarlos al cliente. | Video de 10 segundos e imágenes PNG. | 2 |

### Épica 6: recomendaciones y cotización

| ID | Historia | Criterios de aceptación | Fase |
| --- | --- | --- | --- |
| HU-26 | Como asesor, quiero que el sistema recomiende cantidad, modelo y ubicación de extractores para cotizar rápido. | Al menos dos alternativas, cada una con ACH en calma y con viento medio. Posiciones marcadas en el techo. | 1 |
| HU-27 | Como asesor, quiero un aviso si faltan entradas de aire para no vender extractores que no rendirán. | Compara área de entrada con área de gargantas. Sugiere rejillas con su área. | 1 |
| HU-28 | Como asesor, quiero que proponga la base adecuada según el tipo de teja para evitar errores de instalación. | Base por material y perfil de cubierta tomada del catálogo. | 1 |
| HU-29 | Como asesor, quiero generar la cotización con precios del catálogo para cerrar la venta. | Precios vigentes. Descuentos por rol. Total con impuestos. | 2 |

### Épica 7: reportes

| ID | Historia | Criterios de aceptación | Fase |
| --- | --- | --- | --- |
| HU-30 | Como asesor, quiero un reporte en PDF con resultados, imágenes y supuestos para entregarlo al cliente. | Incluye recinto, escenarios, comparación, propuesta y advertencias de precisión. | 1 |
| HU-31 | Como asesor, quiero un modo presentación para mostrar el proyecto al cliente sin exponer costos ni ajustes internos. | Pantalla completa con visor, comparación y propuesta. Oculta precios de costo, uso de API y configuración. | 2 |

### Épica 8: catálogo y calibración

| ID | Historia | Criterios de aceptación | Fase |
| --- | --- | --- | --- |
| HU-32 | Como ingeniero, quiero cargar la curva de desempeño de cada modelo para que la simulación use datos propios. | Caudal por velocidad de viento y por presión. Versión y fecha de la curva. | 1 |
| HU-33 | Como ingeniero, quiero registrar mediciones de instalaciones reales para calibrar el motor. | Compara lo medido con lo simulado. Ajusta el factor de corrección por modelo. | 1 |
| HU-34 | Como administrador, quiero gestionar productos, precios y bases para mantener el catálogo al día. | Alta, edición y baja lógica. Historial de cambios. | 1 |

### Épica 9: administración y créditos

| ID | Historia | Criterios de aceptación | Fase |
| --- | --- | --- | --- |
| HU-35 | Como administrador, quiero ver tokens y costo de la API de Claude por proyecto para controlar el gasto. | Registro por llamada: modelo, tokens de entrada y salida, costo. Totales por mes. | 1 |
| HU-36 | Como administrador, quiero fijar un tope de costo por proyecto para evitar sorpresas. | Estimación previa al análisis. Bloqueo al superar el tope, con opción de autorizar. | 1 |
| HU-37 | Como administrador, quiero gestionar usuarios y roles para controlar quién cambia qué. | Roles asesor, ingeniero y administrador. Catálogo, precios y clave de API editables solo por el administrador. | 1 |
| HU-38 | Como administrador, quiero registrar la autorización del cliente para usar sus fotos y datos, para cumplir la Ley 1581 de 2012. | Autorización registrada por proyecto. Borrado del proyecto a solicitud. Aviso de que las fotos se envían a la API de Claude. | 1 |
| HU-39 | Como administrador, quiero configurar la clave de la API de Claude una sola vez por equipo para que los asesores no la manejen. | Se guarda cifrada. Nunca se muestra completa. Prueba de conexión al guardarla. | 1 |
| HU-40 | Como asesor, quiero trabajar sin internet durante la visita para no depender de la señal. | Todo funciona sin conexión salvo la reconstrucción con IA y la descarga del clima, que quedan en cola. | 1 |
| HU-41 | Como asesor, quiero exportar e importar un proyecto como un solo archivo para pasarlo a otro funcionario o respaldarlo. | Incluye fotos, modelo, escenarios y resultados. Avisa si la versión de la aplicación es distinta. | 1 |
| HU-42 | Como administrador, quiero que la aplicación se actualice sola para que todos usen el mismo motor y catálogo. | Aviso de versión nueva. Actualización firmada. El reporte indica la versión usada. | 1 |

## Plan por fases, riesgos y preguntas abiertas

El orden propuesto valida primero la física y después construye la experiencia: una animación atractiva sobre números errados es el mayor riesgo del producto.

1. **Fase 0: medir y validar.** Medir las curvas de los modelos de 24" y 31" con el ensayo descrito abajo, y programar el motor nivel 1 como librería en Rust con pruebas. Termina cuando el motor reproduce las mediciones dentro del margen que la empresa acepte; como punto de partida, ±25 %.
2. **Fase 1: primera versión de escritorio.** Instaladores para Windows y macOS, proyectos locales, importación de fotos, reconstrucción con Claude, editor 3D, nivel 1, visor básico de partículas sobre un campo simplificado, recomendación y PDF. Termina cuando un asesor completa un proyecto real de principio a fin sin ayuda.
3. **Fase 2: visualización completa y venta.** Motor nivel 2 en GPU, colores por variable, antes y después, video, cotización, modo presentación, calibración con instalaciones reales y sincronización entre equipos.
4. **Fase 3: precisión y campo.** App de captura para el celular, LiDAR o reconstrucción multivista, CFD de validación y recintos de varias zonas.

### Cómo medir las curvas de los modelos de 24" y 31"

Propuesta de ensayo, inspirada en los montajes de [Khan et al.](https://ideas.repec.org/a/eee/renene/v33y2008i11p2441-2447.html) y de [Lai](https://www.aivc.org/node/30748), que midieron caudal a distintas velocidades de viento:

1. **Banco de prueba.** Una cámara cerrada con el extractor montado arriba, sobre su base real, y una entrada de aire regulable.
2. **Viento controlado.** Un ventilador industrial frente a la turbina, con la velocidad medida por anemómetro a la altura de la turbina, de 0 a 6 m/s en pasos de 1 m/s.
3. **Caudal.** Velocidad media en el cuello, medida en varios puntos de la sección con anemómetro de hilo caliente o de molinete, multiplicada por el área de garganta.
4. **Presión.** Micromanómetro diferencial entre la cámara y el exterior. Repetir cada velocidad con tres o cuatro aperturas de la entrada para obtener caudal contra presión.
5. **Efecto chimenea.** Sin viento, calentar el aire de la cámara y registrar caudal contra diferencia de temperatura.
6. **Revoluciones.** Tacómetro óptico, para ubicar el viento de arranque de cada modelo.
7. **Validación en campo.** En dos o tres instalaciones reales, medir la tasa de ventilación con sensores de CO2, como en este [protocolo aplicado en Bogotá](https://repositorio.unal.edu.co/items/ff0d84d9-b1b8-4648-8bf6-224f183c9a39/full), y compararla con la simulación.

El resultado es una tabla de caudal según viento, presión y diferencia de temperatura para cada modelo, que se carga en el catálogo (HU-32).

La empresa ya tiene anemómetro y lecturas de entre 1,1 y 3 m/s. Si son velocidades en la garganta, equivalen a entre 780 y 2.120 m³/h en el modelo de 31" y entre 550 y 1.500 m³/h en el de 24" (cálculo propio: velocidad por área de garganta). Para que una lectura sirva de calibración debe quedar registrada con estos datos:

- Modelo de extractor y sitio.
- Punto de medición: dentro de la garganta, y en varios puntos de la sección.
- Viento exterior en el mismo momento, medido a la altura de la turbina.
- Temperatura interior y exterior.
- Aberturas abiertas en ese momento y altura del recinto.

El anemómetro cubre los pasos 2 y 3 del ensayo. Faltaría conseguir el micromanómetro, el tacómetro y los sensores de CO2.

### Riesgos

| Riesgo | Efecto | Mitigación |
| --- | --- | --- |
| Modelos propios sin curva medida | Recomendaciones sin respaldo | Fase 0 de medición; mientras tanto, valores provisionales marcados en el reporte |
| Dimensiones mal estimadas desde las fotos | ACH y cantidad de extractores erradas | Medidas obligatorias, confianza visible, revisión humana |
| Curvas de catálogo optimistas | Promesas que la instalación no cumple | Curvas propias, factor de instalación, escenario de calma en el reporte |
| Viento bajo en las ciudades andinas | El extractor rinde menos de lo que el cliente espera | Diseñar con el viento medio local y mostrar siempre el caso sin viento |
| Datos de viento de baja resolución | Viento local distinto al real | Ajuste por terreno, valor editable, medición en sitio en proyectos grandes |
| Animación tomada como CFD exacto | Reclamos del cliente | Etiqueta de carácter ilustrativo; las cifras salen solo del nivel 1 |
| Equipo sin GPU compatible | El nivel 2 tarda más | Respaldo en CPU con menor resolución |
| Clave de API guardada en los equipos | Uso indebido o fuga | Workspace exclusivo con tope de gasto, clave cifrada y rotación periódica |
| Costo de API crece con los reprocesos | Menor margen por proyecto | Guardar el análisis por foto, tope por proyecto, Batch API |

### Preguntas abiertas

- [ ] ¿La garganta de 50 cm es la del modelo de 31" y la de 42 cm la del de 24"?
- [ ] ¿Dónde se tomaron las lecturas de 1,1 a 3 m/s: en la garganta del extractor o al aire libre? ¿Se anotó el viento de ese momento?
- [ ] ¿Los proyectos deben compartirse entre funcionarios desde la primera versión, o basta con exportar e importar archivos?
- [ ] ¿Quién hará las mediciones de la fase 0?
- [ ] ¿La simulación se cobra al cliente o es una herramienta de venta?

## Fuentes

Extractores eólicos y ventilación natural:

- [Lai (2003), ensayos de eficiencia de ventiladores de turbina](https://www.aivc.org/node/28518)
- [Lai (2006), ventilador de turbina con ventilador interno](https://www.aivc.org/node/30748)
- [Khan et al. (2008), comparación de ventiladores de turbina comerciales](https://ideas.repec.org/a/eee/renene/v33y2008i11p2441-2447.html)
- [Jiang et al. (2025), desempeño en condiciones reales](https://ideas.repec.org/a/eee/energy/v333y2025ics0360544225027975.html)
- [REHVA Journal, ventilación doméstica con turbina de eje vertical](https://www.rehva.eu/rehva-journal/chapter/integration-of-domestic-ventilation-systems-with-vertical-axis-wind-turbine-ventilation-technology)
- [Estudio de ventilador de turbina híbrido (2009)](https://www.journals-sathyabama.com/archives/dmt/IJODAM-Int-Journal-July-2009-1.pdf)
- [Salvador Escoda, catálogo técnico de extractor eólico](https://wrs01.salvadorescoda.com/DocTec/10067086.pdf)
- [ECCO, ficha técnica del modelo de 24"](https://documentacion.generadordeprecios.info/documentaciontecnica/ecco/ecco_basica_24p_ft.pdf)
- [Casals, renovaciones de aire por tipo de local](https://casals.com/es/herramientas-de-ventilacion/calculos-de-ventilacion/renovacion-de-aire-en-locales-tipicos)
- [Efecto chimenea, Wikipedia](https://en.wikipedia.org/wiki/Stack_effect)
- [AIVC, efecto del viento en la ventilación](https://www.aivc.org/sites/default/files/airbase_3534.pdf)

API de Claude:

- [Visión: límites y costo de imágenes](https://platform.claude.com/docs/en/build-with-claude/vision)
- [Salidas estructuradas](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)
- [Precios](https://platform.claude.com/docs/en/about-claude/pricing)

Reconstrucción 3D y clima:

- [VGGT](https://arxiv.org/html/2503.11651v1)
- [MapAnything](https://arxiv.org/pdf/2509.13414)
- [S-MUSt3R](https://arxiv.org/html/2602.04517v1)
- [Open-Meteo, API de clima histórico](https://open-meteo.com/en/docs/historical-weather-api)
- [Open-Meteo, origen y resolución de los datos](https://openmeteo.substack.com/i/64601201/how-data-are-stored-and-made-available-through-api)

Colombia y Tauri:

- [Weather Spark, clima promedio de Colombia](https://es.weatherspark.com/countries/CO)
- [Atlas de Viento y Energía Eólica de Colombia, capítulo 1 (UPME e IDEAM)](https://www1.upme.gov.co/Hemeroteca/Impresos/Atlas_de_viento_2006/Capitulo1.pdf)
- [Referencia a la NTC 5183 de ICONTEC](https://repositorio.unal.edu.co/items/efdb05c3-10c4-4461-af82-613f130a1214/full)
- [Medición de ventilación con CO2 en Bogotá, tesis de la Universidad Nacional](https://repositorio.unal.edu.co/items/ff0d84d9-b1b8-4648-8bf6-224f183c9a39/full)
- [Ley 1581 de 2012, protección de datos personales](https://www.alcaldiabogota.gov.co/sisjur/normas/Norma1.jsp?i=49981)
- [Tauri, versiones de webview por sistema](https://v2.tauri.app/reference/webview-versions/)
- [Tauri, plugins oficiales](https://v2.tauri.app/plugin/)
- [WebGPU en los navegadores principales](https://web.dev/blog/webgpu-supported-major-browsers)
- [Workspaces y topes de gasto en la Consola de Claude](https://platform.claude.com/docs/en/manage-claude/workspaces)

Los artículos académicos se consultaron por su resumen público; el texto completo de varios es de pago.
