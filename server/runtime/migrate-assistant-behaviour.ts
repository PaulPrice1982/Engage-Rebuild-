import { atomic, closeDatabase, entity } from './store.ts';
import { materialiseAssistantBehaviour } from '../shared/assistant-behaviour.mjs';

try {
  if (process.env.PUBLIC_ORIGIN !== 'https://engage-dev.mialab.co.uk' ||
      process.env.SQL_DATABASE !== 'Detent-Engage-Dev' || Number(process.env.PORT) !== 3003) {
    throw new Error('Assistant settings migration is restricted to Engage Dev.');
  }

  const workspaces = entity('Workspace');
  const service = { entities: { Workspace: workspaces, BDConfigVersion: entity('BDConfigVersion') } };
  const batchSize = 200;
  const needsCopy = row => !row.assistant_behaviour && row.onboarding?.status !== 'draft' &&
    !['archived', 'deleted'].includes(row.customer_state);
  let copied = 0;
  for (let offset = 0; ; offset += batchSize) {
    const rows = await workspaces.filter({}, 'id', batchSize, offset);
    for (const row of rows) {
      if (!needsCopy(row)) continue;
      await atomic(row.id, async () => {
        const current = await workspaces.get(row.id);
        if (!needsCopy(current)) return;
        await materialiseAssistantBehaviour(service, current);
        copied++;
      });
    }
    if (rows.length < batchSize) break;
  }
  console.log(JSON.stringify({ assistantSettingsMigrated: copied }));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
