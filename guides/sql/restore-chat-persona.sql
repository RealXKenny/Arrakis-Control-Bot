-- Restore an EXISTING chat persona after a game server wipe or reinstall, keeping its original identity.
-- Read "Persona missing after a server wipe" in ../rabbitmq-discord.md first. Back up the game database.
--
-- Use it when Game -> Discord works but Discord/Dashboard -> Game does not and dune.get_players_info returns
-- nothing (or an incomplete row) for the persona. It keeps the hex ID and Funcom ID, so RabbitMQ and the bot and
-- dashboard settings stay as they are. Set target_server to the live server ID first (see the guide).
--
-- All or nothing: it reuses what still matches exactly, recreates only what is missing, never deletes anything
-- and never touches another account. Any unexpected state, and a final get_players_info check that does not
-- return the expected persona, raises an error and rolls the whole transaction back.
-- Verified on 2026-12-15 against director image 2111270-0-shipping; check it against newer schemas.

BEGIN;

DO $restore$
DECLARE
    persona_hex           constant text    := '5E121CE000000004';
    persona_funcom        constant text    := 'ArrakisControl#0001';
    persona_name          constant text    := 'Arrakis Control';
    persona_platform_id   constant text    := 'redblink-console';
    persona_platform_name constant text    := 'RedBlink Console';
    target_server         constant text    := 'REPLACE_WITH_LIVE_SERVER_ID';
    target_partition      constant bigint  := 1;
    target_map            constant text    := 'HaggaBasin';
    target_dimension      constant integer := 0;
    -- The persona's own actor IDs; they must be unused, or still this persona's with the same class.
    actor_ids     constant bigint[] := ARRAY[900000401, 900000402, 900000403];
    actor_classes constant text[]   := ARRAY[
        '/Game/Dune/Characters/Player/BP_DunePlayerController.BP_DunePlayerController_C',
        '/Script/DuneSandbox.DunePlayerState',
        '/Game/Dune/Characters/Player/BP_DunePlayerCharacter.BP_DunePlayerCharacter_C'];

    v_account bigint;
    v_matches integer;
    v_states  integer;
    v_state   dune.encrypted_player_state%ROWTYPE;
    v_owner   bigint;
    v_class   text;
    v_rows    integer;
    v_info    jsonb;
    i         integer;
BEGIN
    IF target_server LIKE 'REPLACE_%' THEN
        RAISE EXCEPTION 'STOP: set target_server to the live server ID first. Nothing changed.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM dune.world_partition WHERE partition_id = target_partition) THEN
        RAISE EXCEPTION 'STOP: partition % does not exist. Nothing changed.', target_partition;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM dune.encrypted_player_state WHERE server_id = target_server) THEN
        RAISE EXCEPTION 'STOP: no character uses server ID %. Nothing changed.', target_server;
    END IF;

    -- 1. Account: keep an exact match, refuse conflicts, otherwise recreate
    SELECT count(*) INTO v_matches
    FROM dune.accounts
    WHERE upper("user") = persona_hex OR funcom_id = persona_funcom;

    IF v_matches > 1 THEN
        RAISE EXCEPTION 'STOP: % accounts hold the hex ID or the Funcom ID. Nothing changed.', v_matches;
    ELSIF v_matches = 1 THEN
        SELECT id INTO v_account FROM dune.accounts WHERE "user" = persona_hex AND funcom_id = persona_funcom;
        IF v_account IS NULL THEN
            RAISE EXCEPTION 'STOP: an account holds only one of the two identifiers. Nothing changed.';
        END IF;
        UPDATE dune.encrypted_accounts
        SET encrypted_platform_id = COALESCE(encrypted_platform_id, dune.encrypt_user_data(persona_platform_id)),
            platform_name         = COALESCE(platform_name, persona_platform_name)
        WHERE id = v_account;
        RAISE NOTICE 'Account %: kept (empty platform fields filled).', v_account;
    ELSE
        INSERT INTO dune.encrypted_accounts
            ("user", encrypted_funcom_id, encrypted_platform_id, platform_name, takeoverable)
        VALUES (persona_hex, dune.encrypt_user_data(persona_funcom),
                dune.encrypt_user_data(persona_platform_id), persona_platform_name, false)
        RETURNING id INTO v_account;
        RAISE NOTICE 'Account %: recreated.', v_account;
    END IF;

    -- 2. Controller, player-state actor and pawn
    FOR i IN 1..3 LOOP
        SELECT owner_account_id, class INTO v_owner, v_class FROM dune.actors WHERE id = actor_ids[i];
        IF FOUND THEN
            IF v_owner IS DISTINCT FROM v_account OR v_class <> actor_classes[i] THEN
                RAISE EXCEPTION 'STOP: actor % is used by another owner or class. Nothing changed.', actor_ids[i];
            END IF;
            RAISE NOTICE 'Actor %: kept.', actor_ids[i];
        ELSE
            INSERT INTO dune.actors
                (id, class, map, partition_id, dimension_index, gas_attributes, properties, owner_account_id, serial)
            VALUES (actor_ids[i], actor_classes[i], target_map, target_partition, target_dimension,
                    '{}'::jsonb, '{}'::jsonb, v_account, 1);
            RAISE NOTICE 'Actor %: recreated.', actor_ids[i];
        END IF;
    END LOOP;

    -- 3. Player state linked to those three actors
    SELECT count(*) INTO v_states FROM dune.encrypted_player_state WHERE account_id = v_account;
    IF v_states > 1 THEN
        RAISE EXCEPTION 'STOP: account % has % player-state rows. Nothing changed.', v_account, v_states;
    ELSIF v_states = 1 THEN
        SELECT * INTO v_state FROM dune.encrypted_player_state WHERE account_id = v_account FOR UPDATE;
        IF (v_state.player_controller_id IS NOT NULL AND v_state.player_controller_id <> actor_ids[1])
           OR (v_state.player_state_id   IS NOT NULL AND v_state.player_state_id   <> actor_ids[2])
           OR (v_state.player_pawn_id    IS NOT NULL AND v_state.player_pawn_id    <> actor_ids[3]) THEN
            RAISE EXCEPTION 'STOP: player state % links other actors. Nothing changed.', v_state.id;
        END IF;
        UPDATE dune.encrypted_player_state
        SET player_controller_id         = actor_ids[1],
            player_state_id              = actor_ids[2],
            player_pawn_id               = actor_ids[3],
            encrypted_character_name     = COALESCE(encrypted_character_name, dune.encrypt_user_data(persona_name)),
            last_avatar_activity         = TIMESTAMPTZ '1970-01-01 00:00:00+00',
            server_id                    = target_server,
            life_state                   = 'Alive',
            online_status                = 'Offline',
            character_state              = 'Active',
            previous_server_partition_id = target_partition,
            is_coriolis_processed        = false,
            return_dimension_index       = target_dimension,
            home_dimension_index         = target_dimension
        WHERE id = v_state.id;
        RAISE NOTICE 'Player state %: relinked.', v_state.id;
    ELSE
        INSERT INTO dune.encrypted_player_state
            (account_id, encrypted_character_name, last_avatar_activity, server_id,
             player_controller_id, player_state_id, player_pawn_id, life_state,
             online_status, character_state, previous_server_partition_id,
             is_coriolis_processed, return_dimension_index, home_dimension_index)
        VALUES (v_account, dune.encrypt_user_data(persona_name),
                TIMESTAMPTZ '1970-01-01 00:00:00+00', target_server,
                actor_ids[1], actor_ids[2], actor_ids[3], 'Alive', 'Offline', 'Active',
                target_partition, false, target_dimension, target_dimension);
        RAISE NOTICE 'Player state: recreated for account %.', v_account;
    END IF;

    -- 4. Verify with the game's own lookup; any mismatch undoes everything above
    SELECT count(*), max(to_jsonb(p)::text)::jsonb INTO v_rows, v_info
    FROM dune.get_players_info(ARRAY[ROW('ByFuncomId', persona_funcom)::dune.playeridentifier]) AS p;

    IF v_rows <> 1
       OR v_info->>'player_id'         IS DISTINCT FROM actor_ids[1]::text
       OR v_info->>'character_name'    IS DISTINCT FROM persona_name
       OR upper(v_info->>'fls_id')     IS DISTINCT FROM persona_hex
       OR v_info->>'funcom_id'         IS DISTINCT FROM persona_funcom
       OR v_info->>'platform_id'       IS DISTINCT FROM persona_platform_id
       OR v_info->>'platform_name'     IS DISTINCT FROM persona_platform_name THEN
        RAISE EXCEPTION 'STOP: get_players_info did not return the expected persona (rows=%, got %). Rolled back.', v_rows, v_info;
    END IF;

    RAISE NOTICE 'VERIFIED: get_players_info returns %', v_info;
END;
$restore$;

COMMIT;

-- Read-back after commit (one row each; the game's own lookup is last)
SELECT id, "user", funcom_id, platform_id, platform_name
FROM dune.accounts WHERE "user" = '5E121CE000000004';

SELECT p.player_id, p.character_name, p.fls_id, p.funcom_id, p.platform_id, p.platform_name
FROM dune.get_players_info(ARRAY[ROW('ByFuncomId', 'ArrakisControl#0001')::dune.playeridentifier]) AS p;
