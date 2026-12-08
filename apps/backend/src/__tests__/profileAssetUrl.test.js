import { expect, it } from "@jest/globals";
import {
  availableProfileAsset,
  sanitizeUser,
} from "../shared/utils/user-utils.js";

it("keeps canonical profile links when the API worker has no local copy", () => {
  const avatar = "/assets/avatar/avatar_999999_1.webp";
  const banner = "/assets/avatar/banner_999999_2.webp";
  expect(availableProfileAsset(avatar)).toBe(avatar);
  expect(sanitizeUser({ avatar, banner })).toMatchObject({ avatar, banner });
});

it("normalizes local absolute links and rejects non-image canonical paths", () => {
  expect(
    availableProfileAsset(
      "http://localhost:5001/assets/avatar/banner_999999_2.webp",
    ),
  ).toBe("/assets/avatar/banner_999999_2.webp");
  expect(availableProfileAsset("/assets/avatar/readme.txt")).toBeNull();
});
