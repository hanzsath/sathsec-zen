export type AdministrationAction = 'bootstrap' | 'recover';

export async function runAdministrationAction(
  action: AdministrationAction,
  handlers: Record<AdministrationAction, () => Promise<void>>,
  disconnect: () => Promise<void>,
  reportError: (error: unknown) => number,
): Promise<number> {
  let exitCode = 0;
  try {
    await handlers[action]();
  } catch (error) {
    exitCode = reportError(error);
  } finally {
    await disconnect();
  }
  return exitCode;
}
