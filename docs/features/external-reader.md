# Lector externo en puerta

En Ingreso, elegir Lector externo una vez. La selección se recuerda en el dispositivo. El campo recibe el foco sin abrir el teclado virtual y vuelve a quedar listo tras cada resultado confirmado. No hace falta pulsar Siguiente lectura.

Compatible con lectores USB/Bluetooth que funcionan como teclado y leen QR. Se aceptan terminadores Enter y Tab; un código completo también se procesa automáticamente después de 120 ms sin cambios. Una lectura inválida limpia el campo. Los resultados permanecen visibles hasta la próxima lectura.

No se encolan entradas mientras se confirma otra. Si no hay respuesta confirmada, se bloquea la lectura nueva y se ofrece reintentar la misma solicitud. La cámara y el ingreso manual conservan su flujo anterior. La entrada de texto no captura teclas globalmente, para mantener accesibles navegación y botones.

Verificación: pruebas con teclado simulado, móvil, códigos inválidos, duplicados, modo recordado y reintento de una respuesta incierta. Falta validar con los modelos físicos de lector y teléfonos de puerta.
