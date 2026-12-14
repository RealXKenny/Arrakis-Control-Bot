import { createPlayerAdminCommand } from "../../../support/commands/playerAdminCommandFactory.js";

const { data, execute } = createPlayerAdminCommand("progression", "unlock-research");

export { data, execute };


export const groupedAction = { data, execute };
