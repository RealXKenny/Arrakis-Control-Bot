import { createPlayerAdminCommand } from "../../../support/commands/playerAdminCommandFactory.js";

const { data, execute } = createPlayerAdminCommand("progression", "unlock-recipe");

export { data, execute };


export const groupedAction = { data, execute };
