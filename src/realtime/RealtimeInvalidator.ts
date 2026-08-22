export type RealtimeChangePayload = {
  table?: string
  schema?: string
  eventType?: string
}

export type RealtimeChannel = {
  on(
    type: "postgres_changes",
    filter: { event: string; schema: string; table?: string },
    callback: (payload: RealtimeChangePayload) => void
  ): RealtimeChannel
  subscribe(): unknown
}

export type RealtimeHost = {
  channel(name: string): RealtimeChannel
  removeChannel(channel: RealtimeChannel): unknown
}

export type RealtimeInvalidatorOptions = {
  schemas: string[]
  tables?: string[]
  onTableChange: (table: string, schema: string) => void | Promise<void>
  onError?: (error: unknown) => void
}

export class RealtimeInvalidator {
  private readonly channels: RealtimeChannel[] = []
  private started = false

  constructor(
    private readonly host: RealtimeHost,
    private readonly options: RealtimeInvalidatorOptions
  ) {}

  start() {
    if (this.started) {
      return
    }
    this.started = true

    const tables = this.options.tables?.filter(Boolean) ?? []

    for (const schema of this.options.schemas) {
      if (tables.length === 0) {
        this.subscribe(schema)
        continue
      }
      for (const table of tables) {
        this.subscribe(schema, table)
      }
    }
  }

  async stop() {
    const channels = [...this.channels]
    this.channels.length = 0
    this.started = false
    await Promise.all(
      channels.map(async (channel) => {
        try {
          await this.host.removeChannel(channel)
        } catch (error) {
          this.options.onError?.(error)
        }
      })
    )
  }

  private subscribe(schema: string, table?: string) {
    const name = table
      ? `supafuse:${schema}:${table}`
      : `supafuse:${schema}`

    const channel = this.host.channel(name)
    channel.on(
      "postgres_changes",
      table
        ? { event: "*", schema, table }
        : { event: "*", schema },
      (payload) => {
        const changedTable = payload.table ?? table
        const changedSchema = payload.schema ?? schema
        if (!changedTable) {
          return
        }
        void Promise.resolve(
          this.options.onTableChange(changedTable, changedSchema)
        ).catch((error) => this.options.onError?.(error))
      }
    )
    channel.subscribe()
    this.channels.push(channel)
  }
}
