import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import ProfileHeader from "../pages/dashboard/profile/ProfileHeader.jsx";
import { profileMediaFrom } from "../shared/utils/profileMedia.js";

it("keeps canonical photos first-party and honors an explicitly cleared value", () => {
  expect(
    profileMediaFrom({
      avatar: null,
      avatar_url: "https://example.test/old-avatar.webp",
      banner: "/assets/avatar/banner_999999_1.webp",
    }),
  ).toEqual({
    avatar: "",
    banner: "/assets/avatar/banner_999999_1.webp?profile-media=2",
  });
});

it("shows the cover fallback after a failed image and retries a newly saved cover", () => {
  const props = {
    user: { name: "Learner", banner: "/assets/avatar/banner_999999_1.webp" },
    personalInfo: {},
    userStats: {},
    bannerFileInputRef: { current: null },
  };
  const { rerender } = render(<ProfileHeader {...props} />);
  fireEvent.error(screen.getAllByAltText("Cover")[0]);
  expect(screen.queryByAltText("Cover")).toBeNull();
  rerender(
    <ProfileHeader
      {...props}
      user={{ ...props.user, banner: "/assets/avatar/banner_999999_2.webp" }}
    />,
  );
  expect(screen.getAllByAltText("Cover")).toHaveLength(2);
});
