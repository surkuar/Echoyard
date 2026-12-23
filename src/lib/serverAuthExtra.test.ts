import { describe, expect, it } from "vitest";
import {
  md4,
  ntlmAuthenticate,
  ntlmNegotiate,
  ntlmUser,
  ntlmv2Responses,
  ntowfv2,
  oauth1Sign,
  parseNtlmChallenge,
} from "./serverAuthExtra";
import { defaultAuth } from "./auth";
import type { NtlmAuth, OAuth1Auth } from "./types";

const hex = (b: Buffer) => b.toString("hex");

describe("md4", () => {
  it("matches RFC 1320's test suite", () => {
    const cases: [string, string][] = [
      ["", "31d6cfe0d16ae931b73c59d7e0c089c0"],
      ["a", "bde52cb31de33e46245e05fbdbd6fb24"],
      ["abc", "a448017aaf21d8525fc10ae87aa6729d"],
      ["message digest", "d9130a8164549fe818874806e1c7014b"],
      ["abcdefghijklmnopqrstuvwxyz", "d79e1c308aa5bbcdeea8ed63df412da9"],
      [
        "12345678901234567890123456789012345678901234567890123456789012345678901234567890",
        "e33b4ddc9c38f2199c3e7b164fcc0536",
      ],
    ];
    for (const [input, out] of cases)
      expect(hex(md4(Buffer.from(input))), input).toBe(out);
  });
});

describe("NTLMv2 (MS-NLMP 4.2.4 test vectors)", () => {
  const challenge = {
    serverChallenge: Buffer.from("0123456789abcdef", "hex"),
    flags: 0xe28a8233,
    targetInfo: Buffer.from(
      "02000c0044006f006d00610069006e0001000c0053006500720076006500720000000000",
      "hex",
    ),
  };
  const key = ntowfv2("User", "Password", "Domain");

  it("derives NTOWFv2", () => {
    expect(hex(key)).toBe("0c868a403bfd7a93a3001ef22ef02e3f");
  });

  it("computes the LMv2 and NTLMv2 responses", () => {
    const { lm, nt } = ntlmv2Responses(
      key,
      challenge,
      Buffer.from("aaaaaaaaaaaaaaaa", "hex"),
      Buffer.alloc(8),
    );
    expect(hex(lm)).toBe("86c35097ac9cec102554764a57cccc19aaaaaaaaaaaaaaaa");
    expect(hex(nt.subarray(0, 16))).toBe("68cd0ab851e51c96aabc927bebef6a1c");
  });

  it("round-trips the messages", () => {
    const negotiate = Buffer.from(ntlmNegotiate().slice(5), "base64");
    expect(negotiate.subarray(0, 8).toString("latin1")).toBe("NTLMSSP\0");
    expect(negotiate.readUInt32LE(8)).toBe(1);

    const type2 = Buffer.alloc(48 + challenge.targetInfo.length);
    type2.write("NTLMSSP\0", 0, "latin1");
    type2.writeUInt32LE(2, 8);
    type2.writeUInt32LE(challenge.flags, 20);
    challenge.serverChallenge.copy(type2, 24);
    type2.writeUInt16LE(challenge.targetInfo.length, 40);
    type2.writeUInt16LE(challenge.targetInfo.length, 42);
    type2.writeUInt32LE(48, 44);
    challenge.targetInfo.copy(type2, 48);
    const parsed = parseNtlmChallenge(
      `Negotiate, NTLM ${type2.toString("base64")}`,
    )!;
    expect(parsed.serverChallenge).toEqual(challenge.serverChallenge);
    expect(parsed.targetInfo).toEqual(challenge.targetInfo);

    const auth: NtlmAuth = {
      type: "ntlm",
      username: "Domain\\User",
      password: "Password",
      domain: "",
      workstation: "COMPUTER",
    };
    const msg = Buffer.from(ntlmAuthenticate(auth, parsed).slice(5), "base64");
    expect(msg.readUInt32LE(8)).toBe(3);
    const field = (i: number) => {
      const len = msg.readUInt16LE(12 + i * 8);
      const off = msg.readUInt32LE(16 + i * 8);
      return msg.subarray(off, off + len);
    };
    expect(field(2).toString("utf16le")).toBe("Domain");
    expect(field(3).toString("utf16le")).toBe("User");
    expect(field(4).toString("utf16le")).toBe("COMPUTER");
    // The server can check the NT response with the user's key.
    const nt = field(1);
    const blob = nt.subarray(16);
    const clientChallenge = blob.subarray(16, 24);
    const { nt: expected } = ntlmv2Responses(
      key,
      parsed,
      clientChallenge,
      blob.subarray(8, 16),
    );
    expect(nt).toEqual(expected);
  });

  it("ignores headers without an NTLM challenge", () => {
    expect(parseNtlmChallenge("Negotiate")).toBeNull();
    expect(parseNtlmChallenge("NTLM")).toBeNull();
    expect(parseNtlmChallenge('Basic realm="x"')).toBeNull();
  });

  it("splits DOMAIN\\user unless a domain is set", () => {
    const base = defaultAuth("ntlm") as NtlmAuth;
    expect(ntlmUser({ ...base, username: "CORP\\ann" })).toEqual({
      user: "ann",
      domain: "CORP",
    });
    expect(ntlmUser({ ...base, username: "ann", domain: "CORP" })).toEqual({
      user: "ann",
      domain: "CORP",
    });
  });
});

describe("OAuth 1.0", () => {
  // The example in OAuth Core 1.0, appendix A.
  const auth: OAuth1Auth = {
    ...(defaultAuth("oauth1") as OAuth1Auth),
    consumerKey: "dpf43f3p2l4k3l03",
    consumerSecret: "kd94hf93k423kf44",
    token: "nnch734d00sl2jdk",
    tokenSecret: "pfkkdhi9sl3r4s00",
  };
  const url = new URL(
    "http://photos.example.net/photos?file=vacation.jpg&size=original",
  );
  const sign = (a: OAuth1Auth, form: [string, string][] = []) =>
    oauth1Sign(a, "GET", url, form, "kllo9940pd9333jh", "1191242096");

  it("signs with HMAC-SHA1 as in the specification's example", () => {
    const { header, url: sent } = sign(auth);
    expect(header).toContain(
      'oauth_signature="tR3%2BTy81lMeYAr%2FFid0kMTYa%2FWM%3D"',
    );
    expect(header).toMatch(/^OAuth oauth_consumer_key="dpf43f3p2l4k3l03"/);
    expect(sent.href).toBe(url.href);
  });

  it("signs form fields from the body", () => {
    const withForm = sign(auth, [["a", "b c"]]).header;
    expect(withForm).not.toContain("tR3%2BTy81lMeYAr");
  });

  it("adds the realm, callback and verifier", () => {
    const { header } = sign({
      ...auth,
      realm: "Photos",
      callback: "https://app.test/cb",
      verifier: "v1",
    });
    expect(header).toMatch(/^OAuth realm="Photos", /);
    expect(header).toContain('oauth_callback="https%3A%2F%2Fapp.test%2Fcb"');
    expect(header).toContain('oauth_verifier="v1"');
  });

  it("puts the parameters in the query when asked", () => {
    const { header, url: sent } = sign({ ...auth, addTo: "query" });
    expect(header).toBeUndefined();
    expect(sent.searchParams.get("file")).toBe("vacation.jpg");
    expect(sent.searchParams.get("oauth_signature")).toBe(
      "tR3+Ty81lMeYAr/Fid0kMTYa/WM=",
    );
  });

  it("supports HMAC-SHA256 and PLAINTEXT", () => {
    const sha256 = sign({ ...auth, signatureMethod: "HMAC-SHA256" }).header!;
    expect(sha256).toContain('oauth_signature_method="HMAC-SHA256"');
    expect(/oauth_signature="([^"]+)"/.exec(sha256)![1]).toMatch(/%3D$/);
    const plain = sign({ ...auth, signatureMethod: "PLAINTEXT" }).header!;
    expect(plain).toContain(
      'oauth_signature="kd94hf93k423kf44%26pfkkdhi9sl3r4s00"',
    );
  });

  it("leaves out the token when there is none", () => {
    expect(sign({ ...auth, token: "", tokenSecret: "" }).header).not.toContain(
      "oauth_token",
    );
  });
});
