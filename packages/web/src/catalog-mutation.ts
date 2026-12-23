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
) {
  if (!collection) {
    await mutationFn(input);
    return;
  }

  const apply = createOptimisticAction<Input>({
    onMutate: change => onMutate(collection, change),
    mutationFn: async change => {
      const {txid} = await mutationFn(change);

      if (txid !== null) {
        await collection.utils.awaitTxId(txid);
      }
    },
  });

  await apply(input).when('settled');
}
