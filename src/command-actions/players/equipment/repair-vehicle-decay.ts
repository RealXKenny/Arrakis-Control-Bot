import { createPlayerAdminCommand } from "../../../support/commands/playerAdminCommandFactory.js";

const { data, execute } = createPlayerAdminCommand("equipment", "repair-vehicle-decay");

export { data, execute };


export const groupedAction = { data, execute };
