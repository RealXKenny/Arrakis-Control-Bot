import { createPlayerAdminCommand } from "../../../support/commands/playerAdminCommandFactory.js";

const { data, execute } = createPlayerAdminCommand("progression", "specialization-max");

export { data, execute };


export const groupedAction = { data, execute };
