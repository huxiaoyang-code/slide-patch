// @anna-ai/app-runtime 0.34 ships only JS. Type only the bridge used here.
declare module '@anna-ai/app-runtime' {
  export class AnnaAppRuntime {
    static connect(): Promise<AnnaAppRuntime>
    readonly app: { id: number; slug?: string; name?: string } | null
    readonly llm: import('./model').HostLlm
    readonly web?: import('./photos/web').HostWeb
    readonly storage: import('./drafts').NamespaceStorage
    readonly windowUuid: string
  }
}
