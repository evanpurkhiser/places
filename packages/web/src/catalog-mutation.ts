import {createOptimisticAction} from '@tanstack/react-db';

import type {CatalogCollections} from './catalog.ts';

export interface CatalogMutation<Table extends keyof CatalogCollections, Input> {
  table: Table;
  onMutate: (collection: CatalogCollections[Table], input: Input) => void;
  mutationFn: (input: Input) => Promise<{txid: number | null}>;
}

export async function runCatalogMutation<Table extends keyof CatalogCollections, Input>(
  collection: CatalogCollections[Table] | undefined,
  {onMutate, mutationFn}: CatalogMutation<Table, Input>,
  input: Input,
): Promise<'snapshot' | 'synced' | 'sync-delayed'> {
  if (!collection) {
    await mutationFn(input);
    return 'snapshot';
  }

  let synced = true;
  const apply = createOptimisticAction<Input>({
    onMutate: change => onMutate(collection, change),
    mutationFn: async change => {
      const {txid} = await mutationFn(change);

      if (txid !== null) {
        // The RPC has committed. A missed acknowledgment must not trigger a write retry.
        try {
          synced = await collection.utils.awaitTxId(txid);
        } catch {
          synced = false;
        }
      }
    },
  });

  await apply(input).when('settled');
  return synced ? 'synced' : 'sync-delayed';
}
