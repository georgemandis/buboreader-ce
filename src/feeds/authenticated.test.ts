// Feeds behind a password. Bubo fetches a feed once and shares it with every
// subscriber, so it cannot hold one person's credentials: such a URL is
// refused wherever a feed can be added, and the password is never repeated.
import { test, expect } from "bun:test";
import { hasCredentials, maskCredentials, authRefusal, AUTH_UNSUPPORTED, NEEDS_PASSWORD } from "./authenticated";

test("a URL with a username or a password carries credentials", () => {
  for (const url of ["https://alice:s3cret@example.com/feed", "https://alice@example.com/feed", "http://:tok@example.com/rss", "https://a%40b.com:p%3Aw@example.com/feed.xml", "HTTPS://Alice:pw@Example.com/feed", "alice:pw@example.com/feed"])
    expect(hasCredentials(url), url).toBe(true);
});
test("ordinary URLs do not, including ones with an @ that is not credentials", () => {
  for (const url of ["https://example.com/feed", "https://example.com/@alice/feed", "https://example.com/feed?email=a@b.com", "https://example.com/feed#me@here", "https://medium.com/feed/@someone", "example.com/feed", "", "not a url"])
    expect(hasCredentials(url), url).toBe(false);
});
test("the password is never repeated: masking keeps the scheme, host and path only", () => {
  expect(maskCredentials("https://alice:s3cret@example.com/private/feed?x=1")).toBe("https://***@example.com/private/feed?x=1");
  expect(maskCredentials("https://alice@example.com/feed")).toBe("https://***@example.com/feed");
  expect(maskCredentials("alice:pw@example.com/feed")).toBe("***@example.com/feed");
  expect(maskCredentials("https://example.com/feed")).toBe("https://example.com/feed");
  for (const url of ["https://alice:s3cret@example.com/feed", "alice:s3cret@example.com/feed"]) {
    expect(maskCredentials(url)).not.toContain("s3cret"); expect(maskCredentials(url)).not.toContain("alice");
    expect(authRefusal(url)).not.toContain("s3cret");
  }
});
test("the lines", () => {
  expect(AUTH_UNSUPPORTED).toBe("Bubo doesn't support password-protected feeds yet.");
  expect(NEEDS_PASSWORD).toBe("This feed asks for a password. Bubo doesn't support password-protected feeds yet.");
  expect(authRefusal("https://alice:pw@example.com/feed")).toBe("https://***@example.com/feed: Bubo doesn't support password-protected feeds yet.");
});
