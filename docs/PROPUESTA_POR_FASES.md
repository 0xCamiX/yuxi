# Propuesta en dos fases

## Requerimiento

Un cliente puede instalar la propuesta por partes. Por ejemplo: una primera
fase con el 50 % de los equipos recomendados, sobre los equipos que producen
calor, y una segunda fase con el 100 %, que completa el resto de la bodega.

## Cómo funciona

- En **Propuesta → Opciones**, con **Dividir en dos fases** en la tarjeta de
  la propuesta, se elige:
  - **La fase 1 instala:** del 10 al 90 % (atajos de 25, 50 y 75 %).
  - **Dónde va la fase 1:**
    - **Sobre las fuentes de calor:** primero los equipos más cercanos a las
      fuentes de calor ubicadas en la planta. Necesita al menos una fuente con
      posición (Modelo 3D → Calor).
    - **Repartida en toda la bodega:** un equipo sí y otro no, en el orden de
      la distribución.
- El núcleo (`engine/phases.rs`, comando `proposal_first_phase`) toma esa parte
  de cada tipo de equipo: turbinas (de todos los grupos juntos), inyectores y
  rejillas. Redondea, y nunca deja una fase vacía ni más grande que la
  completa. La pintura cubre la misma parte de la cubierta.
- Los equipos de la fase 1 quedan **en los mismos lugares** que en la propuesta
  completa (estrategia `manual`). Así, la fase 2 solo agrega lo que falta y no
  se mueve nada de lo ya instalado.
- La fase 1 es una propuesta nueva con `phase: { of, share, focus }`. La
  propuesta completa queda como fase 2.
- En **Opciones** cada tarjeta dice «Fase 1 · 50 % de P1» o «Fase 2 ·
  completa». La fase 2 muestra también **«La fase 2 agrega»**: su costo menos
  el de la fase 1.
- Si la propuesta completa cambia después, **Rehacer desde P1** vuelve a tomar
  los equipos de la fase 1. Se pierden los cambios hechos a mano en la fase 1.
- Si se borra la propuesta completa, la fase 1 queda como una propuesta
  normal.

## Fase 1, fase 2 y completa

- **Fase 2** es lo que la propuesta completa agrega a la fase 1. El núcleo la
  calcula (`second_phase`, comando `proposal_second_phase`): toma las unidades
  de la completa que la fase 1 no tiene en el mismo lugar (menos de 0,25 m).
  La pintura de la fase 2 es la cobertura que falta.
- **La distribución de cada fase se define así:**
  - La fase 1 se edita como cualquier propuesta: se mueven, agregan o quitan
    extractores, inyectores y rejillas.
  - La completa también se edita. La fase 2 se recalcula sola.
  - Si un equipo de la fase 1 queda en un lugar que la completa no tiene, la
    app lo avisa («N equipos de esta fase no están en P1…»). Como nada de la
    fase 1 se retira, la etapa **Completa** es la propuesta completa más esos
    equipos (`complete_stage`): la vista, la simulación y el informe la usan
    así. Si no deben quedar ahí, hay que moverlos también en la completa o
    rehacer la fase.
  - La simulación, el reporte (imágenes y cotización) y la vista compartida
    usan la propuesta completa tal como está guardada. El botón **«Sumar la
    fase 1 a P1»** escribe esos equipos en la completa para que todo coincida.
- **Vista 3D, planta y fachadas:** con una propuesta dividida aparece el
  selector **Fase 1 / Fase 2 / Completa**. Solo se edita la etapa que es la
  propuesta abierta; las otras se ven en solo lectura.
- **Aire de cada etapa:** en la vista 3D de Propuesta, el botón del viento
  anima el aire que mueve la etapa elegida en el escenario de diseño, con sus
  renovaciones y la temperatura interior. En Simulación, con «Con la
  propuesta», el mismo selector elige la etapa y vale para cualquier
  escenario. La fase 2 se simula sola, sin los equipos de la fase 1, para ver
  dónde extraen; con las dos fases puestas la bodega queda como en Completa.
- **Informe PDF:** la sección **«Instalación en dos fases»** trae:
  - un plano con los extractores de la fase 1 rellenos y los de la fase 2
    como anillos;
  - una tabla Hoy / Fase 1 / Fase 2 (agrega) / Completa con lo que instala
    cada una, su costo y las renovaciones, la temperatura interior y la de la
    cubierta en el escenario de diseño. La fase 2 deja la bodega como la
    completa.
  - las tablas **escenario por escenario** (renovaciones, interior y cubierta
    por encima y por debajo) de hoy, la fase 1 y la completa;
  - **lo que instala la fase 1** y **lo que agrega la fase 2**, ítem por
    ítem con precio y total.
  La fila de la fase 2 muestra la bodega con las dos fases instaladas.
  La sección aparece cuando la propuesta abierta es la fase 1 o la completa.

## Límites

- La cotización del informe sigue siendo la de la propuesta abierta.
- Los inyectores que ya existen tienen caudal fijo. En una bodega presurizada
  por ellos, las turbinas no cambian el aire nuevo que entra: la fase 1 puede
  dar las mismas renovaciones que hoy.

## Equipos que generan calor

- En las vistas 3D sube aire caliente de cada equipo: una columna anaranjada
  que se abre y se desvanece. Cuanto más calor da el equipo, más densa y alta
  es. Si solo se conoce la temperatura de la superficie, la vista estima el
  calor con el tamaño del equipo (solo para dibujar; el motor calcula el real).
  El botón de la llama permite dejarla quieta.
- En **Modelo 3D → Calor**, el calor se conoce por potencia, por temperatura
  de la superficie o por **las dos**. La potencia se escribe en **W o kW**; la
  unidad elegida se recuerda y también se usa en las etiquetas de la vista 3D.
  Con las dos, el motor usa la potencia y la temperatura queda como lectura.

## Reporte y enlace sin precios

- En el paso Reporte, el interruptor **«Incluir precios»** decide si el PDF
  muestra dinero. Apagado, el PDF no lleva la cotización, ni la columna de
  costo de las etapas, ni los precios de lo que instala cada fase: solo
  equipos y cantidades. El archivo se guarda terminado en `-no-prices.pdf`.
- Al compartir un enlace con **«Precios y cotización»** apagado, la página no
  muestra cifras en dinero y solo adjunta un informe hecho sin precios. Si no
  hay uno, el diálogo pide generarlo antes en Reporte con el interruptor
  apagado.

## Mano de obra

- En el **Catálogo**, cada extractor, cada ventilador de muro y la pintura
  térmica tienen la casilla **«También incluye mano de obra»** y su valor: por
  unidad (la del extractor cubre también su base) o por m² de pintura. Solo el
  administrador lo cambia.
- En la **Propuesta**, en Costo, la casilla **«Con mano de obra»** la suma al
  total. En una propuesta en dos fases vale para las dos. Si a un producto le
  falta el valor, se avisa cuál es y no se suma.
- El **reporte** y el **enlace** la muestran solo cuando llevan precios: cada
  línea, el subtotal de equipos, el de mano de obra y el total. Sin precios no
  se menciona.

## Reparto a mano: guía y alineación

- Al arrastrar un extractor en la planta de cubierta, si pasa a menos de
  0,6 m de la fila o la columna de otro, se pega a ella y aparece una línea
  guía.
- Para mover varios a la vez se dibuja un recuadro con el mouse desde un
  espacio libre de la planta: los que quedan adentro se seleccionan. Al
  arrastrar uno de ellos se mueven todos y conservan la separación entre sí;
  ninguno sale de la cubierta. Las flechas los corren 0,25 m (1 m con Mayús).
  Mayús o Ctrl con clic agrega o quita uno, y Esc quita la selección.
- Con la distribución «A mano», el botón **«Alinear en filas»** pone los
  extractores en filas rectas paralelas a la cumbrera. Los que estén a menos
  de 1,5 m quedan en la misma fila, y uno que quedó solo se une a la fila más
  cercana. A lo largo de cada fila, los vecinos quedan con la misma
  separación; uno muy apartado conserva su lugar a lo largo de la fila.
- Debajo de la planta de cubierta, arriba en la vista 3D y al lado de la
  planta en el PDF hay una nota con la separación entre extractores en la
  fila, la distancia entre filas y la de los dos más cercanos. Al arrastrar
  un extractor se ve la distancia al más cercano.

## Pestañas Fase 1 y Fase 2

- Con una propuesta en dos fases, las pestañas son **Recomendación · Fase 1 ·
  Fase 2 · Opciones**. Marcar como final, duplicar, dividir y quitar se hace
  solo en **Opciones**, en la tarjeta de cada propuesta.
- Cada fase se edita por su lado: cantidad, modelo y reparto (sobre la
  cumbrera, sobre las fuentes de calor, a mano…). Los equipos de una fase se
  ubican sin encimarse con los de la otra.
- La propuesta completa se guarda siempre como fase 1 más fase 2, así la
  simulación, el reporte y el enlace compartido coinciden.
- Al dividir, «Una mitad de la bodega» hace que, con el 50 %, la fase 1 cubra
  una mitad de la bodega (la del lado de las fuentes de calor) y la fase 2 la
  otra.
- El reporte presenta la fase 1, la fase 2 y el proyecto completo, cada uno con
  su plano y la temperatura interior esperada frente a la de hoy.
- El reporte y el enlace compartido siempre presentan el proyecto completo,
  aunque esté abierta la fase 1: resumen, imágenes, propuesta y cotización.
  Las tres etapas (fase 1, fase 2 y completo) van en su propia sección, cada
  una con su plano y la baja de temperatura frente a hoy. En el enlace, los
  costos de cada etapa solo aparecen con «Precios y cotización» encendido.
