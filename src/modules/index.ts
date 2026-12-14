import type { Migration } from "../core/migrations.ts";

export interface HoshinModule {
  readonly name: string;
  readonly migrations?: readonly Migration[];
}
