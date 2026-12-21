import { describe, expect, it } from "vitest";

import { loadNewAccountReviewConfig } from "../../../src/infrastructure/config/newAccountReview.js";

const CHANNEL = "111111111111111111";
const HOLD = "222222222222222222";
const VERIFIED = "333333333333333333";

describe("new account review settings (#80)", () => {
  it("is off when the minimum age is empty or 0", () => {
    expect(loadNewAccountReviewConfig({})).toBeUndefined();
    expect(loadNewAccountReviewConfig({ NEW_ACCOUNT_MIN_AGE_DAYS: "0", NEW_ACCOUNT_REVIEW_CHANNEL_ID: CHANNEL })).toBeUndefined();
  });

  it("reads the age, channel, role and DM switch", () => {
    expect(loadNewAccountReviewConfig({ NEW_ACCOUNT_MIN_AGE_DAYS: "7", NEW_ACCOUNT_REVIEW_CHANNEL_ID: CHANNEL, NEW_ACCOUNT_HOLD_ROLE_ID: HOLD, NEW_ACCOUNT_DM: "false" }))
      .toEqual({ minAgeDays: 7, reviewChannelId: CHANNEL, holdRoleId: HOLD, dmMember: false });
    expect(loadNewAccountReviewConfig({ NEW_ACCOUNT_MIN_AGE_DAYS: "3", NEW_ACCOUNT_REVIEW_CHANNEL_ID: CHANNEL, VERIFIED_MEMBER_ROLE_ID: VERIFIED }))
      .toEqual({ minAgeDays: 3, reviewChannelId: CHANNEL, holdRoleId: undefined, dmMember: true });
  });

  it("refuses settings that would hold members with no way to review or limit them", () => {
    expect(() => loadNewAccountReviewConfig({ NEW_ACCOUNT_MIN_AGE_DAYS: "400", NEW_ACCOUNT_REVIEW_CHANNEL_ID: CHANNEL, NEW_ACCOUNT_HOLD_ROLE_ID: HOLD })).toThrow("NEW_ACCOUNT_MIN_AGE_DAYS");
    expect(() => loadNewAccountReviewConfig({ NEW_ACCOUNT_MIN_AGE_DAYS: "1.5", NEW_ACCOUNT_REVIEW_CHANNEL_ID: CHANNEL, NEW_ACCOUNT_HOLD_ROLE_ID: HOLD })).toThrow("NEW_ACCOUNT_MIN_AGE_DAYS");
    expect(() => loadNewAccountReviewConfig({ NEW_ACCOUNT_MIN_AGE_DAYS: "7", NEW_ACCOUNT_HOLD_ROLE_ID: HOLD })).toThrow("NEW_ACCOUNT_REVIEW_CHANNEL_ID");
    expect(() => loadNewAccountReviewConfig({ NEW_ACCOUNT_MIN_AGE_DAYS: "7", NEW_ACCOUNT_REVIEW_CHANNEL_ID: CHANNEL })).toThrow("NEW_ACCOUNT_HOLD_ROLE_ID or VERIFIED_MEMBER_ROLE_ID");
    expect(() => loadNewAccountReviewConfig({ NEW_ACCOUNT_MIN_AGE_DAYS: "7", NEW_ACCOUNT_REVIEW_CHANNEL_ID: CHANNEL, NEW_ACCOUNT_HOLD_ROLE_ID: "role" })).toThrow("NEW_ACCOUNT_HOLD_ROLE_ID");
    expect(() => loadNewAccountReviewConfig({ NEW_ACCOUNT_MIN_AGE_DAYS: "7", NEW_ACCOUNT_REVIEW_CHANNEL_ID: CHANNEL, NEW_ACCOUNT_HOLD_ROLE_ID: VERIFIED, VERIFIED_MEMBER_ROLE_ID: VERIFIED })).toThrow("must not be the verified role");
    expect(() => loadNewAccountReviewConfig({ NEW_ACCOUNT_MIN_AGE_DAYS: "7", NEW_ACCOUNT_REVIEW_CHANNEL_ID: CHANNEL, NEW_ACCOUNT_HOLD_ROLE_ID: HOLD, NEW_ACCOUNT_DM: "maybe" })).toThrow("NEW_ACCOUNT_DM");
  });
});
