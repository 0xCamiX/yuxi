# Propuesta en dos fases

## Requerimiento

Un cliente puede instalar la propuesta por partes. Por ejemplo: una primera
fase con el 50 % de los equipos recomendados, sobre los equipos que producen
calor, y una segunda fase con el 100 %, que completa el resto de la bodega.

## Cómo funciona

- En **Propuesta → Nueva opción → Dividir en dos fases**, o con el botón de
  capas en cada tarjeta de **Opciones**, se elige:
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
  La sección aparece cuando la propuesta abierta es la fase 1 o la completa.

## Límites

- La cotización del informe sigue siendo la de la propuesta abierta.
- Los inyectores que ya existen tienen caudal fijo. En una bodega presurizada
  por ellos, las turbinas no cambian el aire nuevo que entra: la fase 1 puede
  dar las mismas renovaciones que hoy.
