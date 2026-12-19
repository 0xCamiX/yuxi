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

## Límites

- El informe PDF trata la propuesta abierta, como antes. Todavía no presenta
  las dos fases juntas.
- Los inyectores que ya existen tienen caudal fijo. En una bodega presurizada
  por ellos, las turbinas no cambian el aire nuevo que entra: la fase 1 puede
  dar las mismas renovaciones que hoy.
