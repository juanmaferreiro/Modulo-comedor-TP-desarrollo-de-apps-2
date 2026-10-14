import { randomUUID } from "node:crypto";
import amqp from "amqplib";
import { config } from "../../config";
import { eventEnvelopeSchema } from "../../schemas";
import { handleEvent } from "../../services/inbox.service";
import { log, runWithContext } from "../../utils/context";

// Consumidor RabbitMQ segun el contrato §10.3:
// - prefetch acotado y ack manual;
// - inbox con el eventId en la misma transaccion que el efecto (handleEvent);
// - ack solo despues de persistir; ante error, nack sin requeue para que CORE
//   aplique su retry con backoff y, al agotarlo, la DLQ.
// La cola (dining.backoffice-sync.v1) se pide por PR a contracts/topology.yaml:
// aca NO se declaran exchanges, colas ni bindings.
export async function startAmqpConsumer() {
  try {
    const connection = await amqp.connect(config.events.amqpUrl);
    const channel = await connection.createChannel();
    await channel.prefetch(20);

    connection.on("close", () => {
      log.error("Conexion AMQP cerrada, reintentando en 5 s");
      setTimeout(startAmqpConsumer, 5000);
    });

    await channel.consume(config.events.amqpQueue, async (message) => {
      if (!message) return;

      const parsed = eventEnvelopeSchema.safeParse((() => {
        try { return JSON.parse(message.content.toString()); } catch { return null; }
      })());

      // Schema invalido: error permanente, va directo a la DLQ.
      if (!parsed.success) {
        log.error("Evento con envelope invalido", { deliveryTag: message.fields.deliveryTag });
        channel.nack(message, false, false);
        return;
      }

      try {
        await runWithContext({ correlationId: parsed.data.correlationId ?? randomUUID() }, () => handleEvent(parsed.data));
        channel.ack(message);
      } catch (error) {
        log.error("Error procesando evento", { eventId: parsed.data.eventId, error: (error as Error).message });
        channel.nack(message, false, false);
      }
    }, { noAck: false });

    log.info("Consumidor AMQP iniciado", { queue: config.events.amqpQueue });
  } catch (error) {
    log.error("No se pudo conectar a RabbitMQ, reintentando en 10 s", { error: (error as Error).message });
    setTimeout(startAmqpConsumer, 10000);
  }
}
