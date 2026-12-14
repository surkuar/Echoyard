import { describe, expect, it } from "vitest";
import {
  awsHeaders,
  awsUrl,
  digestHeader,
  parseDigestChallenge,
} from "./serverAuth";
import type { AwsAuth, DigestAuth } from "./types";

const user: DigestAuth = {
  type: "digest",
  username: "Mufasa",
  password: "Circle of Life",
};

describe("Digest", () => {
  // The example in RFC 7616, section 3.9.1.
  const offer = (algorithm: string) =>
    `Digest realm="http-auth@example.org", qop="auth, auth-int", ` +
    `algorithm=${algorithm}, ` +
    `nonce="7ypf/xlj9XXwfDPEoM4URrv/xwf94BcCAzFZH4GiTo0v", ` +
    `opaque="FQhe/qaU925kfnzjCev0ciny7QMkPqMAFRtzCUYo5tdS"`;
  const answer = (header: string, auth = user) =>
    digestHeader(
      auth,
      parseDigestChallenge(header)!,
      "GET",
      new URL("http://example.org/dir/index.html"),
      "f2/wE4q74E6zIJEtWaHKaf5wv/H5QzzpXusqGemxURZJ",
    );

  it("answers an MD5 challenge", () => {
    const header = answer(offer("MD5"));
    expect(header).toContain('response="8ca523f5e9506fed4657c9700eebdbec"');
    expect(header).toContain('uri="/dir/index.html"');
    expect(header).toContain("qop=auth, nc=00000001");
    expect(header).toContain('username="Mufasa"');
  });

  it("answers a SHA-256 challenge, preferring it over MD5", () => {
    const header = answer(`${offer("MD5")}, ${offer("SHA-256")}`);
    expect(header).toContain("algorithm=SHA-256");
    expect(header).toContain(
      'response="753927fa0e85d155564e2e272a28d1802ca10daf4496794697cf8db5856cb6c1"',
    );
  });

  it("handles -sess, a challenge without qop, and unusual names", () => {
    expect(answer(offer("MD5-sess"))).toContain("algorithm=MD5-sess");
    const legacy = answer('Digest realm="r", nonce="n"');
    expect(legacy).not.toContain("qop=");
    expect(legacy).not.toContain("opaque=");
    expect(
      answer('Digest realm="r", nonce="n"', { ...user, username: 'a"b' }),
    ).toContain('username="a\\"b"');
    expect(
      answer('Digest realm="r", nonce="n"', { ...user, username: "Zoë" }),
    ).toContain("username*=UTF-8''Zo%C3%AB");
  });

  it("picks Digest out of other challenges and skips what it can't do", () => {
    expect(
      parseDigestChallenge('Basic realm="a", Digest realm="b", nonce="n"'),
    ).toEqual({ realm: "b", nonce: "n" });
    expect(parseDigestChallenge('Basic realm="a"')).toBeNull();
    expect(parseDigestChallenge('Digest realm="a"')).toBeNull();
    expect(parseDigestChallenge('Digest nonce="n", qop="auth-int"')).toBeNull();
    expect(
      parseDigestChallenge('Digest nonce="n", algorithm=SHA-512-256'),
    ).toBeNull();
  });
});

describe("AWS Signature v4", () => {
  const auth: AwsAuth = {
    type: "awsv4",
    accessKey: "AKIDEXAMPLE",
    secretKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
    sessionToken: "",
    region: "us-east-1",
    service: "iam",
  };
  const now = new Date("2015-08-30T12:36:00Z");
  const sign = (
    a: AwsAuth,
    url: string,
    headers: Record<string, string> = {},
    at = now,
  ) =>
    Object.fromEntries(
      awsHeaders(
        a,
        "GET",
        awsUrl(new URL(url)),
        new Headers(headers),
        new Uint8Array(),
        at,
      ),
    );

  // The IAM ListUsers example from AWS's signing documentation.
  it("matches AWS's IAM example", () => {
    const signed = sign(
      auth,
      "https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08",
      { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
    );
    expect(signed["x-amz-date"]).toBe("20150830T123600Z");
    expect(signed.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, " +
        "SignedHeaders=content-type;host;x-amz-date, " +
        "Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7",
    );
  });

  // The "GET Bucket Lifecycle" example from the S3 documentation.
  it("matches AWS's S3 example", () => {
    const signed = sign(
      {
        ...auth,
        accessKey: "AKIAIOSFODNN7EXAMPLE",
        secretKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        service: "s3",
        region: "",
      },
      "https://examplebucket.s3.amazonaws.com/?lifecycle",
      {},
      new Date("2013-05-24T00:00:00Z"),
    );
    expect(signed.authorization).toContain(
      "Signature=fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543",
    );
    expect(signed["x-amz-content-sha256"]).toMatch(/^e3b0c442/);
  });

  it("adds and signs a session token", () => {
    const signed = sign({ ...auth, sessionToken: "tok" }, "https://a.test/");
    expect(signed["x-amz-security-token"]).toBe("tok");
    expect(signed.authorization).toContain("x-amz-security-token,");
  });

  it("encodes the path and query one way, keeping their order", () => {
    expect(
      awsUrl(new URL("https://a.test/a b/(c)?z=1+2&a=%2B&flag")).href,
    ).toBe("https://a.test/a%20b/%28c%29?z=1%202&a=%2B&flag=");
  });
});
