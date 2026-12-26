import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, pbkdf2Sync, sign as nodeSign, verify as nodeVerify, X509Certificate } from "node:crypto";
import { test } from "node:test";

import {
  Asn1Tag, AeadContext, ByteReader, ByteWriter, Certificate, ChaCha20Stream, Ed25519KeyPair,
  Ed25519Point, HandshakeReassembler, HandshakeType, HmacDrbg, HmacSha256, KeySchedule, Oid,
  P256KeyPair, P256Point, Poly1305, PrimeField, RandomSource, RecordReader, Sha256, Sha512,
  TlsClient, TlsError, TlsServer, TranscriptHash, X25519KeyPair, alertName, asciiDecode, asciiEncode,
  base64Decode, base64Encode, base64UrlDecode, base64UrlEncode, bigIntToBytesBE, bigIntToBytesLE,
  bitFlagsFromBitString, bitLengthOfBytes, bitStringFromBitFlags, buildAlert, buildCertificateMessage,
  buildCertificateVerify, buildClientHello, buildEncryptedExtensions, buildFinished, buildKeyUpdate,
  buildNewSessionTicket, buildServerHello, bytesEqual, bytesToBigIntBE, bytesToBigIntLE,
  certificateSummary, certificateVerifyContent, chacha20Block, chacha20Keystream, chacha20Poly1305Open,
  chacha20Poly1305OpenCombined, chacha20Poly1305Seal, chacha20Xor, clampX25519Scalar, cloneBytes,
  compareBytes, concatBytes, constantTimeEqual, countLeadingZeroBytes, createCertificate,
  createSelfSignedCertificate, decodeBitStringContent, decodeBooleanContent, decodeDerLength,
  decodeIntegerContent, decodeOidContent, decodeStringContent, decodeTimeContent, decodeU16BE,
  decodeU16LE, decodeU24BE, decodeU32BE, decodeU32LE, decodeU64BE, deriveDeterministicBytes,
  deriveRecordNonce, describeEndpoint, describeNode, deterministicRandom, dnsNameMatches,
  ecdhP256, ecdsaP256Sign, ecdsaP256Verify, ecdsaSignatureFromBytes, ecdsaSignatureToBytes,
  ed25519PublicKeyFromSeed, ed25519Sign, ed25519Verify, ed25519VerifyStrict, emptyHash, encodeAlertRecord,
  encodeBitString, encodeBoolean, encodeChangeCipherSpecRecord, encodeContext, encodeDerLength,
  encodeDerTlv, encodeExplicitContext, encodeGeneralNames, encodeHandshakeMessage, encodeHandshakeRecord,
  encodeIa5String, encodeInteger, encodeIpAddress, encodeKeyUsage, encodeName, encodeNull,
  encodeOctetString, encodeOid, encodePlaintextRecord, encodePrintableString, encodeRecordHeader,
  encodeSequence, encodeSet, encodeSubjectPublicKeyInfo, encodeTime, encodeU16BE, encodeU16LE,
  encodeU24BE, encodeU32BE, encodeU32LE, encodeU64BE, encodeU8, encodeUniversal, encodeUtcTime,
  encodeUtf8String, encodeVisibleString, extendedGcd, fail, filledBytes, fingerprintHex, finishedVerifyData,
  formatIpAddress, formatName, fragmentPlaintext, fragmentProtected, generateEd25519KeyPair,
  generateP256KeyPair, generateX25519KeyPair, getBitBE, getBitLE, hashBlockSize, hashByName, hashLength,
  hexDecode, hexEncode, hkdf, hkdfExpand, hkdfExpandLabel, hkdfExtract, hmac, hmacSha256, hmacSha512,
  hostnameMatchesSan, isAllZero, isLowOrderX25519Point, isProbablyPrime, isQuadraticResidue,
  isSystemRandomAvailable, legendreSymbol, lengthPrefixed8, lengthPrefixed16, lengthPrefixed24,
  modDiv, modInv, modNormalize, modPow, modSqrtPrime, nameFromCommonName, negotiateAlpn,
  negotiateCipherSuite, nextTrafficSecret, oidToString, p256CofactorCheck, p256OrderCheck,
  p256PublicKeyFromPrivate, padLeftBytes, padRightBytes, parseAlert, parseAsn1, parseAsn1Sequence,
  parseCertificate, parseCertificateMessage, parseCertificatePem, parseCertificateVerify, parseClientHello,
  parseEncryptedExtensions, parseFinished, parseGeneralNames, parseHandshakeMessage, parseKeyUpdate,
  parseName, parseNewSessionTicket, parseRecordHeader, parseServerHello, parseSubjectPublicKeyInfo,
  pbkdf2, pemDecode, pemEncode, poly1305Mac, protectRecord, pskBinderValue, randomBigIntBelow,
  randomBytes, reencodeNode, reverseBytes, rfc6979GenerateK, runHandshake, sha256, sha512, signData,
  splitRecords, stripLeadingZeroBytes, subjectKeyIdFromPublicKey, syntheticMessageHash, systemRandomBytes,
  trafficKeysFromSecret, unprotectRecord, utf8Decode, utf8Encode, validateDnsName, validateRecordHeader,
  validateX25519PublicKey, verifyCertificateChain, verifyData, verifyFinished, verifyHmacSha256,
  windowedScalarMultiply, scalarMultiplyDoubleAndAdd, x25519, x25519Base, x25519SharedSecret,
  xchacha20Poly1305Open, xchacha20Poly1305Seal, xorBytes, xorInto, zeroBytes, zeroize, gcdBigInt,
  encodeGeneralizedTime, encodeBasicConstraints, encodeCertificateExtension, parseExtensions, encodeExtensions,
  encodeServerNameExtension, parseServerNameExtension, encodeAlpnExtension, parseAlpnExtension,
  encodeKeyShareClient, parseKeyShareClient, encodeSupportedGroups, parseSupportedGroups,
  encodeSignatureAlgorithms, parseSignatureAlgorithms, encodeSupportedVersionsClient,
  parseSupportedVersionsClient, fatalAlertRecord, hchacha20, deriveSecret, finishedKeyFromSecret,
  signatureSchemeForKeyType, keyTypeForSignatureScheme, commonNameOf, algorithmIdentifier,
  signatureAlgorithmOid, keyTypeFromSignatureOid, publicKeyForPrivate, encodeImplicitContext,
} from "../src/tls/index.mjs";

const hex = (bytes) => hexEncode(bytes);
const unhex = (text) => hexDecode(text);
const text = (bytes) => utf8Decode(bytes);

test("bytes helpers round trip encodings and integers", () => {
  const data = unhex("00010280ff");
  assert.equal(hex(data), "00010280ff");
  assert.equal(hexEncode(data, true), "00010280FF");
  assert.deepEqual(hexDecode(" 00 01\n02 "), unhex("000102"));
  assert.throws(() => hexDecode("abc"), TlsError);
  assert.throws(() => hexDecode("zz"), TlsError);
  assert.equal(base64Encode(utf8Encode("hello?")), "aGVsbG8/");
  assert.equal(text(base64Decode("aGVsbG8/")), "hello?");
  assert.equal(base64UrlEncode(unhex("fbff")), "-_8");
  assert.deepEqual(base64UrlDecode("-_8"), unhex("fbff"));
  assert.throws(() => base64Decode("a!bc"), TlsError);
  assert.equal(text(utf8Encode("zażółć")), "zażółć");
  assert.throws(() => utf8Decode(unhex("ff")), TlsError);
  assert.equal(asciiDecode(asciiEncode("tls13")), "tls13");
  assert.throws(() => asciiEncode("ł"), TlsError);
  assert.deepEqual(encodeU8(255), unhex("ff"));
  assert.equal(decodeU16BE(encodeU16BE(0x1303)), 0x1303);
  assert.equal(decodeU24BE(encodeU24BE(0xabcdef)), 0xabcdef);
  assert.equal(decodeU32BE(encodeU32BE(4000000000)), 4000000000);
  assert.equal(decodeU64BE(encodeU64BE(0x0102030405060708n)), 0x0102030405060708n);
  assert.equal(decodeU16LE(encodeU16LE(0x1234)), 0x1234);
  assert.equal(decodeU32LE(encodeU32LE(0x12345678)), 0x12345678);
  assert.equal(bytesToBigIntBE(unhex("0100")), 256n);
  assert.equal(bytesToBigIntLE(unhex("0001")), 256n);
  assert.deepEqual(bigIntToBytesBE(256n, 4), unhex("00000100"));
  assert.deepEqual(bigIntToBytesLE(256n, 4), unhex("00010000"));
  assert.deepEqual(reverseBytes(unhex("010203")), unhex("030201"));
  assert.equal(bitLengthOfBytes(unhex("0080")), 8);
  assert.equal(getBitBE(unhex("80"), 0), 1);
  assert.equal(getBitLE(unhex("01"), 0), 1);
  assert.equal(countLeadingZeroBytes(unhex("000001")), 2);
  assert.deepEqual(stripLeadingZeroBytes(unhex("000001")), unhex("01"));
  assert.deepEqual(padLeftBytes(unhex("01"), 3), unhex("000001"));
  assert.deepEqual(padRightBytes(unhex("01"), 3, 9), unhex("010909"));
  assert.equal(compareBytes(unhex("01"), unhex("02")), -1);
  assert.equal(compareBytes(unhex("02"), unhex("01")), 1);
  assert.equal(compareBytes(unhex("01"), unhex("01")), 0);
  assert.deepEqual(xorBytes(unhex("ff0f"), unhex("0ff0")), unhex("f0ff"));
  const target = unhex("0000");
  xorInto(target, unhex("abcd"), 0);
  assert.deepEqual(target, unhex("abcd"));
  assert.ok(constantTimeEqual(unhex("abcd"), unhex("abcd")));
  assert.ok(!constantTimeEqual(unhex("abcd"), unhex("abce")));
  assert.ok(bytesEqual(cloneBytes(data), data));
  assert.ok(isAllZero(zeroBytes(4)));
  assert.deepEqual(filledBytes(3, 7), unhex("070707"));
  const wiped = unhex("0102");
  zeroize(wiped);
  assert.ok(isAllZero(wiped));
  assert.equal(fingerprintHex(unhex("abcd"), 1), "ab:cd");
  const pem = pemEncode("TEST", unhex("010203"));
  assert.deepEqual(pemDecode(pem, "TEST").der, unhex("010203"));
  assert.throws(() => pemDecode(pem, "OTHER"), TlsError);
  assert.deepEqual(lengthPrefixed8(unhex("aabb")), unhex("02aabb"));
  assert.deepEqual(lengthPrefixed16(unhex("aa")), unhex("0001aa"));
  assert.deepEqual(lengthPrefixed24(unhex("aa")), unhex("000001aa"));
  assert.throws(() => fail("boom"), TlsError);
});

test("byte reader and writer enforce bounds", () => {
  const writer = new ByteWriter();
  writer.writeByte(1).writeU16(0x0203).writeU24(0x040506).writeU32(0x0708090a);
  writer.writeU64(11n).writeVector8(unhex("cc")).writeVector16(unhex("dd"));
  writer.writeVector24(unhex("ee")).writeVector32(unhex("ff")).writeAscii("hi").writeUtf8("ł");
  writer.writeZeros(2).writeRepeated(9, 2);
  const reader = new ByteReader(writer.build(), "test");
  assert.equal(reader.readByte(), 1);
  assert.equal(reader.readU16(), 0x0203);
  assert.equal(reader.readU24(), 0x040506);
  assert.equal(reader.readU32(), 0x0708090a);
  assert.equal(reader.readU64(), 11n);
  assert.deepEqual(reader.readVector8(), unhex("cc"));
  assert.deepEqual(reader.vectorReader16().rest(), unhex("dd"));
  assert.deepEqual(reader.readVector24(), unhex("ee"));
  assert.deepEqual(reader.readVector32(), unhex("ff"));
  assert.equal(reader.readAscii(2), "hi");
  assert.equal(reader.readUtf8(2), "ł");
  assert.deepEqual(reader.read(2), unhex("0000"));
  assert.deepEqual(reader.peek(2), unhex("0909"));
  assert.equal(reader.peekByte(), 9);
  reader.skip(2);
  assert.ok(reader.eof());
  reader.ensureDone();
  assert.throws(() => reader.readByte(), TlsError);
  const clone = reader.clone();
  clone.rewind();
  assert.equal(clone.position, 0);
  assert.equal(clone.expectByte(1), 1);
  assert.throws(() => clone.expectBytes(unhex("ffff")), TlsError);
  assert.equal(writer.length, writer.build().length);
  writer.clear();
  assert.equal(writer.length, 0);
  const sub = new ByteReader(unhex("01020304")).subReader(2);
  assert.deepEqual(sub.rest(), unhex("0102"));
});

test("sha256 and sha512 match known vectors and node crypto", () => {
  assert.equal(hex(sha256(utf8Encode("abc"))), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(hex(sha256(new Uint8Array(0))), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(hex(sha512(utf8Encode("abc"))), "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f");
  for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 127, 128, 129, 1000]) {
    const data = deterministicRandom(`hash-${length}`).bytes(length);
    assert.equal(hex(sha256(data)), createHash("sha256").update(data).digest("hex"));
    assert.equal(hex(sha512(data)), createHash("sha512").update(data).digest("hex"));
  }
  const incremental = new Sha256();
  incremental.update(utf8Encode("a")).update(utf8Encode("bc"));
  assert.deepEqual(incremental.digest(), sha256(utf8Encode("abc")));
  assert.deepEqual(incremental.clone().digest(), sha256(utf8Encode("abc")));
  const incremental512 = new Sha512();
  incremental512.update("ab").update("c");
  assert.deepEqual(incremental512.digest(), sha512(utf8Encode("abc")));
  assert.equal(hashLength("sha256"), 32);
  assert.equal(hashLength("SHA-512"), 64);
  assert.equal(hashBlockSize("sha256"), 64);
  assert.equal(hashBlockSize("sha512"), 128);
  assert.deepEqual(hashByName("sha256", utf8Encode("x")), sha256(utf8Encode("x")));
  assert.deepEqual(emptyHash(), sha256(new Uint8Array(0)));
  const transcript = new TranscriptHash();
  transcript.update(utf8Encode("a")).update(utf8Encode("b"));
  assert.deepEqual(transcript.digest(), sha256(utf8Encode("ab")));
  assert.deepEqual(transcript.digestOf(utf8Encode("c")), sha256(utf8Encode("abc")));
  assert.equal(transcript.messageCount, 2);
  assert.ok(transcript.equals(transcript.clone()));
});

test("hmac hkdf and pbkdf2 match rfc vectors and node crypto", () => {
  assert.equal(hex(hmacSha256(new Uint8Array(20).fill(0x0b), utf8Encode("Hi There"))),
    "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7");
  assert.equal(hex(hmacSha256(utf8Encode("Jefe"), utf8Encode("what do ya want for nothing?"))),
    "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
  const longKey = deterministicRandom("long-hmac-key").bytes(200);
  assert.equal(hex(hmacSha512(longKey, utf8Encode("data"))),
    createHmac("sha512", longKey).update("data").digest("hex"));
  assert.equal(hex(hmac("sha256", utf8Encode("k"), utf8Encode("d"))), hex(hmacSha256(utf8Encode("k"), utf8Encode("d"))));
  const hmacContext = new HmacSha256(utf8Encode("key"));
  hmacContext.update("da").update("ta");
  assert.ok(hmacContext.verify(hmacSha256(utf8Encode("key"), utf8Encode("data"))));
  assert.ok(verifyHmacSha256(utf8Encode("key"), utf8Encode("data"), hmacContext.digest()));
  const ikm = new Uint8Array(22).fill(0x0b);
  const salt = unhex("000102030405060708090a0b0c");
  const info = unhex("f0f1f2f3f4f5f6f7f8f9");
  assert.equal(hex(hkdfExtract(salt, ikm)), "077709362c2e32df0ddc3f0dc47bba6390b6c73bb50f9c3122ec844ad7c2b3e5");
  assert.equal(hex(hkdf(ikm, salt, info, 42)),
    "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865");
  assert.equal(hex(hkdfExpand(hkdfExtract(salt, ikm), info, 42)), hex(hkdf(ikm, salt, info, 42)));
  assert.equal(hex(hkdf(ikm, salt, info, 42)),
    Buffer.from(hkdfSync("sha256", ikm, salt, info, 42)).toString("hex"));
  assert.equal(hex(pbkdf2(utf8Encode("password"), utf8Encode("salt"), 1, 32)),
    "120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b");
  assert.equal(hex(pbkdf2("password", utf8Encode("salt"), 100, 40)),
    pbkdf2Sync("password", "salt", 100, 40, "sha256").toString("hex"));
});

test("random sources are deterministic when seeded and bounded", () => {
  const a = deterministicRandom("seed-a");
  const b = deterministicRandom("seed-a");
  assert.deepEqual(a.bytes(64), b.bytes(64));
  const drbg = new HmacDrbg(new Uint8Array(32).fill(3), "personal");
  const value = drbg.integerBelow(10);
  assert.ok(value >= 0 && value < 10);
  assert.ok(drbg.bigintBelow(1000n) < 1000n);
  assert.equal(drbg.shuffle([1, 2, 3]).length, 3);
  assert.ok([1, 2, 3].includes(drbg.pick([1, 2, 3])));
  drbg.reseed(new Uint8Array(32).fill(4));
  assert.equal(drbg.generate(10).length, 10);
  assert.equal(typeof drbg.uint32(), "number");
  assert.equal(systemRandomBytes(16).length, 16);
  assert.ok(isSystemRandomAvailable());
  assert.equal(randomBytes(8, "fixed").length, 8);
  assert.ok(randomBigIntBelow(50n, "fixed") < 50n);
  const source = new RandomSource("deterministic", "x");
  assert.equal(source.bytes(4).length, 4);
  assert.ok(source.integerBelow(5) < 5);
  assert.ok(source.bigintBelow(5n) < 5n);
  const systemSource = new RandomSource("system");
  assert.equal(systemSource.bytes(4).length, 4);
  assert.ok(systemSource.integerBelow(5) < 5);
  assert.ok(systemSource.bigintBelow(5n) < 5n);
  assert.deepEqual(deriveDeterministicBytes(unhex("0102"), "label", 40),
    deriveDeterministicBytes(unhex("0102"), "label", 40));
  assert.throws(() => new HmacDrbg(new Uint8Array(4)), TlsError);
});

test("chacha20 poly1305 and aead match rfc8439 and node crypto", () => {
  const key = unhex("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f");
  const nonce = unhex("000000090000004a00000000");
  assert.equal(hex(chacha20Block(key, nonce, 1)).startsWith("10f1e7e4d13b5915500fdd1fa32071c4"), true);
  const stream = new ChaCha20Stream(key, nonce, 1);
  assert.deepEqual(stream.process(new Uint8Array(64)), chacha20Block(key, nonce, 1));
  stream.seek(1);
  assert.deepEqual(stream.process(new Uint8Array(10)), chacha20Keystream(key, nonce, 10, 1));
  const plaintext = utf8Encode("Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.");
  const aeadKey = unhex("808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f");
  const aeadNonce = unhex("070000004041424344454647");
  const aad = unhex("50515253c0c1c2c3c4c5c6c7");
  const sealed = chacha20Poly1305Seal(aeadKey, aeadNonce, plaintext, aad);
  assert.equal(hex(sealed.tag), "1ae10b594f09e26a7e902ecbd0600691");
  assert.equal(hex(sealed.ciphertext).startsWith("d31a8d34648e60db7b86afbc53ef7ec2"), true);
  assert.deepEqual(chacha20Poly1305Open(aeadKey, aeadNonce, sealed.ciphertext, sealed.tag, aad), plaintext);
  assert.deepEqual(chacha20Poly1305OpenCombined(aeadKey, aeadNonce, sealed.combined, aad), plaintext);
  const cipher = createCipheriv("chacha20-poly1305", aeadKey, aeadNonce, { authTagLength: 16 });
  cipher.setAAD(aad);
  const nodeCiphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  assert.equal(hex(sealed.ciphertext), nodeCiphertext.toString("hex"));
  assert.equal(hex(sealed.tag), cipher.getAuthTag().toString("hex"));
  const decipher = createDecipheriv("chacha20-poly1305", aeadKey, aeadNonce, { authTagLength: 16 });
  decipher.setAAD(aad);
  decipher.setAuthTag(sealed.tag);
  assert.deepEqual(new Uint8Array(Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()])), plaintext);
  const tampered = cloneBytes(sealed.ciphertext);
  tampered[0] ^= 1;
  assert.throws(() => chacha20Poly1305Open(aeadKey, aeadNonce, tampered, sealed.tag, aad), TlsError);
  const polyKey = unhex("85d6be7857556d337f4452fe42d506a80103808afb0db2fd4abff6af4149f51b");
  assert.equal(hex(poly1305Mac(polyKey, utf8Encode("Cryptographic Forum Research Group"))),
    "a8061dc1305136c6c22b8baf0c0127a9");
  const poly = new Poly1305(polyKey);
  poly.update(utf8Encode("Cryptographic Forum ")).update(utf8Encode("Research Group"));
  assert.ok(poly.verify(unhex("a8061dc1305136c6c22b8baf0c0127a9")));
  const xsealed = xchacha20Poly1305Seal(aeadKey, new Uint8Array(24).fill(5), plaintext, aad);
  assert.deepEqual(xchacha20Poly1305Open(aeadKey, new Uint8Array(24).fill(5), xsealed.ciphertext, xsealed.tag, aad), plaintext);
  assert.equal(hchacha20(aeadKey, new Uint8Array(16).fill(1)).length, 32);
  assert.deepEqual(chacha20Xor(key, nonce, chacha20Xor(key, nonce, plaintext, 3), 3), plaintext);
  const iv = unhex("0102030405060708090a0b0c");
  assert.deepEqual(deriveRecordNonce(iv, 0n), iv);
  assert.notDeepEqual(deriveRecordNonce(iv, 1n), iv);
  const ctxA = new AeadContext(aeadKey, iv);
  const ctxB = new AeadContext(aeadKey, iv);
  const first = ctxA.seal(utf8Encode("one"), aad);
  assert.deepEqual(ctxB.open(first.ciphertext, first.tag, aad), utf8Encode("one"));
  const second = ctxA.seal(utf8Encode("two"), aad);
  assert.deepEqual(ctxB.openCombined(second.combined, aad), utf8Encode("two"));
  assert.equal(ctxA.sequenceNumber, 2n);
  ctxA.rekey(aeadKey, iv);
  assert.equal(ctxA.sequenceNumber, 0n);
  assert.equal(ctxA.clone().sequenceNumber, 0n);
});

test("prime field arithmetic", () => {
  const field = new PrimeField(1000003n, "test");
  assert.equal(field.add(1000002n, 2n), 1n);
  assert.equal(field.sub(1n, 2n), 1000002n);
  assert.equal(field.mul(123n, field.inv(123n)), 1n);
  assert.equal(field.div(10n, 2n), 5n);
  assert.equal(field.neg(1n), 1000002n);
  assert.equal(field.pow(2n, 10n), 1024n);
  assert.equal(field.square(9n), 81n);
  assert.equal(field.sqrt(81n), 9n);
  assert.ok(field.equals(1000004n, 1n));
  assert.ok(field.isZero(1000003n));
  assert.ok(field.isOne(1000004n));
  assert.equal(field.fromBytesBE(unhex("0100")), 256n);
  assert.equal(field.fromBytesLE(unhex("0001")), 256n);
  assert.equal(field.fromBytesBEReduced(bigIntToBytesBE(1000004n)), 1n);
  assert.deepEqual(field.toBytesBE(256n, 2), unhex("0100"));
  assert.deepEqual(field.toBytesLE(256n, 2), unhex("0001"));
  assert.equal(modNormalize(-1n, 7n), 6n);
  assert.equal(modPow(2n, 10n, 1000n), 24n);
  assert.equal(modInv(3n, 7n), 5n);
  assert.equal(modDiv(6n, 3n, 7n), 2n);
  assert.equal(modSqrtPrime(4n, 7n), 2n);
  assert.equal(legendreSymbol(2n, 7n), 1);
  assert.equal(legendreSymbol(3n, 7n), -1);
  assert.ok(isQuadraticResidue(2n, 7n));
  assert.equal(gcdBigInt(54n, 24n), 6n);
  const egcd = extendedGcd(54n, 24n);
  assert.equal(egcd.gcd, 6n);
  assert.equal(54n * egcd.x + 24n * egcd.y, 6n);
  assert.ok(isProbablyPrime(1000003n));
  assert.ok(!isProbablyPrime(1000004n));
  const add = (a, b) => a + b;
  const dbl = (a) => a * 2;
  assert.equal(scalarMultiplyDoubleAndAdd(13n, 3, 0, add, dbl), 39);
  assert.equal(windowedScalarMultiply(13n, 3, 0, add, dbl, 2), 39);
  assert.equal(windowedScalarMultiply(0n, 3, 0, add, dbl, 4), 0);
});

test("x25519 matches rfc7748 and node crypto", () => {
  const alicePrivate = unhex("77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a");
  const alicePublic = unhex("8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a");
  const bobPrivate = deterministicRandom("bob-private").bytes(32);
  assert.deepEqual(x25519Base(alicePrivate), alicePublic);
  const pairA = generateX25519KeyPair("alice");
  const pairB = generateX25519KeyPair("bob");
  assert.deepEqual(x25519SharedSecret(pairA.privateKey, pairB.publicKey),
    x25519SharedSecret(pairB.privateKey, pairA.publicKey));
  const nodeAlice = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b656e04220420", "hex"), alicePrivate]), format: "der", type: "pkcs8" });
  const nodeBobPublic = createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b656e032100", "hex"), pairB.publicKey]), format: "der", type: "spki" });
  assert.equal(hex(x25519SharedSecret(alicePrivate, pairB.publicKey)),
    diffieHellman({ privateKey: nodeAlice, publicKey: nodeBobPublic }).toString("hex"));
  assert.equal(clampX25519Scalar(new Uint8Array(32).fill(255))[0], 248);
  assert.throws(() => x25519SharedSecret(alicePrivate, new Uint8Array(32)), TlsError);
  assert.ok(isLowOrderX25519Point(new Uint8Array(32)));
  assert.throws(() => validateX25519PublicKey(new Uint8Array(32)), TlsError);
  assert.ok(validateX25519PublicKey(alicePublic));
  const keyPair = X25519KeyPair.generate("class-seed");
  assert.deepEqual(keyPair.exportPublicKey(), x25519Base(keyPair.exportPrivateKey()));
  assert.equal(keyPair.deriveSharedSecret(pairB.publicKey).length, 32);
  assert.deepEqual(X25519KeyPair.fromPrivateKey(bobPrivate).publicKey, x25519Base(bobPrivate));
  keyPair.destroy();
  assert.ok(isAllZero(keyPair.privateKey));
});

test("ed25519 signs verifies and cross checks with node crypto", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pkcs8 = privateKey.export({ format: "der", type: "pkcs8" });
  const seed = new Uint8Array(pkcs8.subarray(pkcs8.length - 32));
  const spki = publicKey.export({ format: "der", type: "spki" });
  const rawPublic = new Uint8Array(spki.subarray(spki.length - 32));
  assert.deepEqual(ed25519PublicKeyFromSeed(seed), rawPublic);
  const message = utf8Encode("templeos-paw ed25519 cross check");
  const signature = ed25519Sign(seed, message);
  assert.ok(ed25519Verify(rawPublic, message, signature));
  assert.ok(ed25519VerifyStrict(rawPublic, message, signature));
  assert.ok(nodeVerify(null, message, publicKey, signature));
  const nodeSignature = nodeSign(null, message, privateKey);
  assert.deepEqual(new Uint8Array(nodeSignature), signature);
  assert.ok(!ed25519Verify(rawPublic, utf8Encode("other"), signature));
  const tampered = cloneBytes(signature);
  tampered[40] ^= 1;
  assert.ok(!ed25519Verify(rawPublic, message, tampered));
  const pair = Ed25519KeyPair.generate("ed-seed");
  assert.ok(pair.verify(message, pair.sign(message)));
  assert.deepEqual(pair.exportPublicKey(), ed25519PublicKeyFromSeed(pair.exportSeed()));
  const generated = generateEd25519KeyPair("ed-seed-2");
  assert.equal(generated.publicKey.length, 32);
  const base = Ed25519Point.base();
  assert.ok(base.isOnCurve());
  assert.deepEqual(Ed25519Point.decode(base.encode()).encode(), base.encode());
  assert.ok(base.scalarMultiply(0n).isIdentity());
  assert.ok(base.add(base.neg()).isIdentity());
  assert.ok(base.double().equals(base.add(base)));
  assert.ok(base.subtract(base).isIdentity());
  assert.throws(() => Ed25519Point.decode(new Uint8Array(32).fill(255)), TlsError);
});

test("p256 ecdsa and ecdh cross check with node crypto", () => {
  const one = new Uint8Array(32);
  one[31] = 1;
  const generatorPublic = p256PublicKeyFromPrivate(one);
  assert.equal(hex(generatorPublic).startsWith("046b17d1f2e12c4247"), true);
  assert.ok(p256OrderCheck());
  assert.ok(p256CofactorCheck(generatorPublic));
  const pair = P256KeyPair.generate("p256-seed");
  const other = generateP256KeyPair("p256-other");
  const message = utf8Encode("ecdsa cross check");
  const signature = ecdsaP256Sign(pair.privateKey, message);
  assert.ok(ecdsaP256Verify(pair.publicKey, message, signature));
  assert.ok(!ecdsaP256Verify(pair.publicKey, utf8Encode("nope"), signature));
  assert.deepEqual(ecdsaSignatureFromBytes(ecdsaSignatureToBytes(signature)), signature);
  assert.ok(pair.verify(message, pair.sign(message)));
  assert.equal(pair.signBytes(message).length, 64);
  const x = pair.publicKey.subarray(1, 33);
  const y = pair.publicKey.subarray(33, 65);
  const nodePrivate = createPrivateKey({ key: { kty: "EC", crv: "P-256", d: base64UrlEncode(pair.privateKey), x: base64UrlEncode(x), y: base64UrlEncode(y) }, format: "jwk" });
  const nodePublic = createPublicKey(nodePrivate);
  assert.ok(nodeVerify("sha256", message, { key: nodePublic, dsaEncoding: "ieee-p1363" }, ecdsaSignatureToBytes(signature)));
  const nodeSignature = nodeSign("sha256", message, { key: nodePrivate, dsaEncoding: "ieee-p1363" });
  assert.ok(ecdsaP256Verify(pair.publicKey, message, ecdsaSignatureFromBytes(new Uint8Array(nodeSignature))));
  assert.deepEqual(ecdhP256(pair.privateKey, other.publicKey), ecdhP256(other.privateKey, pair.publicKey));
  assert.deepEqual(pair.deriveSharedSecret(other.publicKey), ecdhP256(pair.privateKey, other.publicKey));
  assert.ok(rfc6979GenerateK(pair.privateKey, sha256(message)) > 0n);
  const point = P256Point.decode(pair.publicKey);
  assert.ok(point.isOnCurve());
  assert.deepEqual(P256Point.decode(point.encodeCompressed()).encodeUncompressed(), pair.publicKey);
  assert.ok(point.add(point.neg()).infinity);
  assert.ok(point.double().equals(point.add(point)));
  assert.ok(point.subtract(point).infinity);
  assert.ok(P256Point.generator().scalarMultiply(1n).equals(P256Point.generator()));
  pair.destroy();
  assert.ok(isAllZero(pair.privateKey));
});

test("asn1 der encoding and parsing", () => {
  assert.deepEqual(encodeInteger(0n), unhex("020100"));
  assert.deepEqual(encodeInteger(127n), unhex("02017f"));
  assert.deepEqual(encodeInteger(128n), unhex("02020080"));
  assert.deepEqual(encodeInteger(-128n), unhex("020180"));
  assert.deepEqual(encodeInteger(-129n), unhex("0202ff7f"));
  assert.equal(parseAsn1(encodeInteger(-123456789n)).asInteger(), -123456789n);
  assert.equal(decodeIntegerContent(unhex("0080")), 128n);
  assert.throws(() => decodeIntegerContent(unhex("007f")), TlsError);
  assert.deepEqual(encodeBoolean(true), unhex("0101ff"));
  assert.equal(decodeBooleanContent(unhex("00")), false);
  assert.throws(() => decodeBooleanContent(unhex("01")), TlsError);
  assert.deepEqual(encodeNull(), unhex("0500"));
  assert.deepEqual(encodeOctetString(unhex("aabb")), unhex("0402aabb"));
  assert.deepEqual(decodeBitStringContent(unhex("03a8")), { bytes: unhex("a8"), unusedBits: 3 });
  assert.deepEqual(parseAsn1(encodeBitString(unhex("a0"), 5)).asBitString().bytes, unhex("a0"));
  const flagsDer = bitStringFromBitFlags([true, false, true]);
  assert.deepEqual(bitFlagsFromBitString(parseAsn1(flagsDer).content, 3), [true, false, true]);
  assert.equal(parseAsn1(encodeOid("1.3.101.112")).asOid(), "1.3.101.112");
  assert.deepEqual(decodeOidContent(unhex("2b6570")), [1, 3, 101, 112]);
  assert.equal(oidToString([2, 5, 4, 3]), "2.5.4.3");
  assert.equal(parseAsn1(encodeUtf8String("zażółć")).asString(), "zażółć");
  assert.equal(parseAsn1(encodePrintableString("PL")).asString(), "PL");
  assert.throws(() => encodePrintableString("ł"), TlsError);
  assert.equal(parseAsn1(encodeIa5String("example.com")).asString(), "example.com");
  assert.equal(parseAsn1(encodeVisibleString("visible")).asString(), "visible");
  assert.equal(decodeStringContent(Asn1Tag.UTF8_STRING, utf8Encode("x")), "x");
  const date = new Date(Date.UTC(2030, 0, 2, 3, 4, 5));
  assert.equal(parseAsn1(encodeUtcTime(date)).asTime().getTime(), date.getTime());
  assert.equal(parseAsn1(encodeTime(date)).asTime().getTime(), date.getTime());
  const farDate = new Date(Date.UTC(2060, 5, 6, 7, 8, 9));
  assert.equal(parseAsn1(encodeGeneralizedTime(farDate)).asTime().getTime(), farDate.getTime());
  assert.equal(decodeTimeContent(Asn1Tag.UTC_TIME, utf8Encode("300102030405Z")).getUTCFullYear(), 2030);
  assert.deepEqual(encodeDerLength(127), unhex("7f"));
  assert.deepEqual(encodeDerLength(128), unhex("8180"));
  assert.deepEqual(encodeDerLength(256), unhex("820100"));
  const lengthReader = new ByteReader(unhex("820100"));
  assert.equal(decodeDerLength(lengthReader), 256);
  assert.throws(() => decodeDerLength(new ByteReader(unhex("80"))), TlsError);
  const sequence = encodeSequence([encodeInteger(1n), encodeUtf8String("a")]);
  const node = parseAsn1(sequence);
  assert.equal(node.children().length, 2);
  assert.equal(node.child(0).asInteger(), 1n);
  assert.deepEqual(reencodeNode(node), sequence);
  assert.ok(describeNode(node).includes("universal tag 16"));
  const set = parseAsn1(encodeSet([encodeInteger(2n), encodeInteger(1n)]));
  assert.equal(set.children()[0].asInteger(), 1n);
  assert.equal(parseAsn1Sequence(concatBytes([encodeInteger(1n), encodeInteger(2n)])).length, 2);
  const explicit = parseAsn1(encodeExplicitContext(3, encodeInteger(7n)));
  assert.equal(explicit.expectContext(3).innerNode().asInteger(), 7n);
  assert.equal(parseAsn1(encodeContext(2, false, utf8Encode("dns"))).tag, 2);
  assert.equal(parseAsn1(encodeImplicitContext(2, false, utf8Encode("dns"))).tag, 2);
  assert.equal(parseAsn1(encodeUniversal(Asn1Tag.INTEGER, false, unhex("05"))).asInteger(), 5n);
  assert.deepEqual(encodeDerTlv(0x02, unhex("05")), unhex("020105"));
  assert.throws(() => parseAsn1(unhex("3003020101ff")), TlsError);
  assert.throws(() => parseAsn1(unhex("020201")), TlsError);
});

function makeCaAndLeaf() {
  const caSeed = deterministicRandom("ca-seed").bytes(32);
  const leafSeed = deterministicRandom("leaf-seed").bytes(32);
  const ca = createSelfSignedCertificate({
    keyType: "ed25519", privateKey: caSeed, serial: 100n,
    subjectName: [{ type: "O", value: "TempleOS Paw" }, { type: "CN", value: "Test CA" }],
    isCa: true, pathLength: 1,
  });
  const leaf = createCertificate({
    subjectKeyType: "ed25519", subjectPublicKey: ed25519PublicKeyFromSeed(leafSeed),
    issuerKeyType: "ed25519", issuerPrivateKey: caSeed,
    subjectName: nameFromCommonName("example.com", "TempleOS Paw"),
    issuerName: [{ type: "O", value: "TempleOS Paw" }, { type: "CN", value: "Test CA" }],
    serial: 101n,
    san: { dns: ["example.com", "*.example.com"], ip: ["127.0.0.1", "::1"], email: ["a@example.com"], uri: ["https://example.com/"] },
    extKeyUsage: [Oid.SERVER_AUTH, Oid.CLIENT_AUTH],
  });
  return { ca, leaf, caSeed, leafSeed };
}

test("x509 certificates chains san and node parser cross check", () => {
  const { ca, leaf, leafSeed } = makeCaAndLeaf();
  assert.equal(leaf.subjectCommonName, "example.com");
  assert.equal(leaf.issuerCommonName, "Test CA");
  assert.equal(commonNameOf(leaf.subject), "example.com");
  assert.ok(formatName(leaf.subject).includes("CN=example.com"));
  assert.ok(ca.isCa);
  assert.equal(ca.pathLength, 1);
  assert.deepEqual(leaf.san.dns, ["example.com", "*.example.com"]);
  assert.deepEqual(leaf.san.ip, ["127.0.0.1", "0:0:0:0:0:0:0:1"]);
  assert.ok(leaf.matchesHostname("example.com"));
  assert.ok(leaf.matchesHostname("www.example.com"));
  assert.ok(!leaf.matchesHostname("a.b.example.com"));
  assert.ok(leaf.matchesHostname("127.0.0.1"));
  assert.ok(!leaf.matchesHostname("other.example"));
  assert.ok(dnsNameMatches("*.example.com", "www.example.com"));
  assert.ok(!dnsNameMatches("*.example.com", "example.com"));
  assert.ok(hostnameMatchesSan(leaf.san, "www.example.com"));
  assert.equal(validateDnsName("Example.COM"), "example.com");
  assert.throws(() => validateDnsName("-bad.example"), TlsError);
  const result = verifyCertificateChain([leaf, ca], { trustedRoots: [ca], hostname: "www.example.com", requiredEku: Oid.SERVER_AUTH });
  assert.ok(result.ok && result.anchored);
  assert.ok(verifyCertificateChain([leaf], { trustedRoots: [ca] }).anchored);
  assert.throws(() => verifyCertificateChain([leaf, ca], { trustedRoots: [ca], hostname: "nope.example" }), TlsError);
  assert.ok(ca.verifySelfSigned());
  assert.ok(leaf.verifySignatureWith(ca));
  const reparsed = parseCertificate(leaf.der);
  assert.equal(reparsed.fingerprintHex(), leaf.fingerprintHex());
  assert.deepEqual(reparsed.fingerprintSha256(), sha256(leaf.der));
  assert.equal(parseCertificatePem(leaf.toPem()).serial, 101n);
  assert.ok(certificateSummary(leaf).includes("subject:"));
  const nodeCert = new X509Certificate(leaf.der);
  assert.ok(nodeCert.subject.includes("example.com"));
  assert.ok(nodeCert.issuer.includes("Test CA"));
  assert.equal(nodeCert.fingerprint256.replaceAll(":", "").toLowerCase(), leaf.fingerprintHex());
  assert.ok(nodeCert.verify(new X509Certificate(ca.der).publicKey));
  assert.ok(nodeCert.checkHost("www.example.com"));
  assert.equal(nodeCert.checkHost("a.b.example.com"), undefined);
  const spki = parseSubjectPublicKeyInfo(parseAsn1(encodeSubjectPublicKeyInfo("ed25519", leaf.publicKey)));
  assert.equal(spki.keyType, "ed25519");
  assert.deepEqual(spki.publicKey, leaf.publicKey);
  const nameDer = encodeName([{ type: "C", value: "pl" }, { type: "CN", value: "x.example" }]);
  assert.equal(parseName(parseAsn1(nameDer))[0].value, "PL");
  assert.deepEqual(parseGeneralNames(parseAsn1(encodeGeneralNames({ dns: ["a.example"], ip: ["10.0.0.1"] }))).dns, ["a.example"]);
  assert.equal(formatIpAddress(encodeIpAddress("::1")), "0:0:0:0:0:0:0:1");
  assert.equal(formatIpAddress(encodeIpAddress("192.168.0.1")), "192.168.0.1");
  assert.equal(parseAsn1(encodeBasicConstraints(true, 0)).children().length, 2);
  assert.ok(encodeKeyUsage(["DIGITAL_SIGNATURE"]).length > 0);
  assert.equal(subjectKeyIdFromPublicKey(leaf.publicKey).length, 20);
  assert.equal(signatureAlgorithmOid("ed25519"), Oid.ED25519);
  assert.equal(keyTypeFromSignatureOid(Oid.ECDSA_SHA256), "p256");
  assert.deepEqual(publicKeyForPrivate("ed25519", leafSeed), leaf.publicKey);
  const signed = signData("ed25519", leafSeed, utf8Encode("data"));
  assert.ok(verifyData("ed25519", leaf.publicKey, utf8Encode("data"), signed));
  assert.ok(algorithmIdentifier(Oid.ED25519).length > 0);
  assert.ok(encodeCertificateExtension(Oid.BASIC_CONSTRAINTS, true, encodeBasicConstraints(false)).length > 0);
  assert.ok(leaf.isValidAt(new Date()));
  assert.ok(!leaf.isExpiredAt(new Date()));
  assert.ok(!leaf.isNotYetValidAt(new Date()));
});

test("x509 expired not yet valid and p256 certificates", () => {
  const seed = deterministicRandom("expired-seed").bytes(32);
  const expired = createSelfSignedCertificate({
    keyType: "ed25519", privateKey: seed,
    subjectName: [{ type: "CN", value: "old.example" }],
    san: { dns: ["old.example"] },
    notBefore: new Date(Date.UTC(2020, 0, 1)),
    notAfter: new Date(Date.UTC(2021, 0, 1)),
  });
  assert.ok(expired.isExpiredAt(new Date(Date.UTC(2022, 0, 1))));
  assert.throws(() => verifyCertificateChain([expired], { allowSelfSigned: true, date: new Date(Date.UTC(2022, 0, 1)) }), TlsError);
  const future = createSelfSignedCertificate({
    keyType: "ed25519", privateKey: seed,
    subjectName: [{ type: "CN", value: "future.example" }],
    notBefore: new Date(Date.UTC(2040, 0, 1)),
    notAfter: new Date(Date.UTC(2041, 0, 1)),
  });
  assert.ok(future.isNotYetValidAt(new Date(Date.UTC(2030, 0, 1))));
  const p256 = generateP256KeyPair("cert-p256");
  const cert = createSelfSignedCertificate({
    keyType: "p256", privateKey: p256.privateKey,
    subjectName: [{ type: "CN", value: "p256.example" }],
    san: { dns: ["p256.example"] },
    extKeyUsage: [Oid.SERVER_AUTH],
  });
  assert.equal(cert.keyType, "p256");
  assert.ok(cert.verifySelfSigned());
  assert.ok(verifyCertificateChain([cert], { trustedRoots: [cert], hostname: "p256.example" }).ok);
  const nodeCert = new X509Certificate(cert.der);
  assert.ok(nodeCert.verify(nodeCert.publicKey));
  const tampered = cloneBytes(cert.der);
  tampered[tampered.length - 3] ^= 1;
  assert.ok(!parseCertificate(tampered).verifySelfSigned());
});

test("handshake message codecs and extensions", () => {
  const keyPair = generateX25519KeyPair("hello-keys");
  const built = buildClientHello({
    random: new Uint8Array(32).fill(1),
    legacySessionId: new Uint8Array(32).fill(2),
    serverName: "example.com",
    alpn: ["h2", "http/1.1"],
    keyShares: [{ group: 0x001d, keyExchange: keyPair.publicKey }],
  });
  const clientHello = parseClientHello(built.message);
  assert.equal(clientHello.serverName, "example.com");
  assert.deepEqual(clientHello.alpn, ["h2", "http/1.1"]);
  assert.equal(clientHello.keyShares[0].group, 0x001d);
  assert.deepEqual(clientHello.supportedVersions, [0x0304]);
  const serverHelloMessage = buildServerHello({
    random: new Uint8Array(32).fill(3),
    legacySessionIdEcho: new Uint8Array(32).fill(2),
    keyShare: { group: 0x001d, keyExchange: keyPair.publicKey },
  });
  const serverHello = parseServerHello(serverHelloMessage);
  assert.equal(serverHello.selectedVersion, 0x0304);
  assert.equal(serverHello.keyShare.group, 0x001d);
  assert.ok(!serverHello.isHelloRetryRequest);
  const ee = parseEncryptedExtensions(buildEncryptedExtensions({ alpn: "h2" }));
  assert.equal(ee.alpn, "h2");
  const { leaf } = makeCaAndLeaf();
  const certMessage = parseCertificateMessage(buildCertificateMessage([leaf.der]));
  assert.deepEqual(certMessage.certificates[0].der, leaf.der);
  const cv = parseCertificateVerify(buildCertificateVerify(0x0807, new Uint8Array(64).fill(9)));
  assert.equal(cv.signatureScheme, 0x0807);
  assert.equal(certificateVerifyContent("server", sha256(utf8Encode("t"))).length, 64 + 33 + 1 + 32);
  assert.deepEqual(parseFinished(buildFinished(new Uint8Array(32).fill(4))).verifyData, new Uint8Array(32).fill(4));
  const ticket = parseNewSessionTicket(buildNewSessionTicket({
    lifetime: 100, ageAdd: 7, nonce: unhex("0102"), ticket: unhex("aabbcc"),
  }));
  assert.equal(ticket.lifetime, 100);
  assert.deepEqual(ticket.ticket, unhex("aabbcc"));
  assert.equal(parseKeyUpdate(buildKeyUpdate(true)).requested, true);
  assert.deepEqual(parseAlert(buildAlert(2, 40)), { level: 2, description: 40, name: "handshake_failure", fatal: true });
  assert.equal(alertName(120), "no_application_protocol");
  assert.equal(parseHandshakeMessage(encodeHandshakeMessage(HandshakeType.FINISHED, unhex("0102"))).type, 20);
  assert.equal(syntheticMessageHash(built.message)[0], 254);
  assert.equal(parseServerNameExtension(encodeServerNameExtension("a.example")), "a.example");
  assert.deepEqual(parseAlpnExtension(encodeAlpnExtension(["h2"])), ["h2"]);
  assert.equal(parseKeyShareClient(encodeKeyShareClient([{ group: 29, keyExchange: keyPair.publicKey }]))[0].group, 29);
  assert.deepEqual(parseSupportedGroups(encodeSupportedGroups([29, 23])), [29, 23]);
  assert.deepEqual(parseSignatureAlgorithms(encodeSignatureAlgorithms([0x0807])), [0x0807]);
  assert.deepEqual(parseSupportedVersionsClient(encodeSupportedVersionsClient([0x0304])), [0x0304]);
  const extensionsReader = new ByteReader(encodeExtensions([{ type: 16, data: encodeAlpnExtension(["h2"]) }]));
  assert.equal(parseExtensions(extensionsReader).list[0].type, 16);
  assert.equal(negotiateAlpn(["http/1.1", "h2"], ["h2", "http/1.1"]), "h2");
  assert.throws(() => negotiateAlpn(["spdy"], ["h2"]), TlsError);
  assert.equal(negotiateCipherSuite([0x1301, 0x1303], [0x1303]), 0x1303);
  assert.throws(() => negotiateCipherSuite([0x1301], [0x1303]), TlsError);
  assert.equal(signatureSchemeForKeyType("p256"), 0x0403);
  assert.equal(keyTypeForSignatureScheme(0x0807), "ed25519");
});

test("key schedule labels finished and psk binder", () => {
  const secret = new Uint8Array(32).fill(8);
  const expanded = hkdfExpandLabel(secret, "key", new Uint8Array(0), 32);
  assert.equal(expanded.length, 32);
  assert.notDeepEqual(expanded, hkdfExpandLabel(secret, "iv", new Uint8Array(0), 32));
  assert.equal(deriveSecret(secret, "derived", emptyHash()).length, 32);
  const schedule = new KeySchedule(null);
  const transcriptHash = sha256(utf8Encode("ch-sh"));
  const handshake = schedule.deriveHandshakeSecret(new Uint8Array(32).fill(9), transcriptHash);
  const master = schedule.deriveMasterSecret(sha256(utf8Encode("up-to-server-finished")));
  assert.notDeepEqual(handshake.clientHandshakeTrafficSecret, handshake.serverHandshakeTrafficSecret);
  assert.notDeepEqual(master.clientApplicationTrafficSecret, master.serverApplicationTrafficSecret);
  schedule.deriveResumptionMasterSecret(sha256(utf8Encode("up-to-client-finished")));
  assert.equal(schedule.pskFromResumptionNonce(unhex("0102")).length, 32);
  assert.equal(schedule.exporterSecret("exporter label", sha256(utf8Encode("ctx")), 16).length, 16);
  assert.equal(schedule.binderKey().length, 32);
  assert.equal(schedule.externalBinderKey().length, 32);
  assert.equal(schedule.clientEarlyTrafficSecret(transcriptHash).length, 32);
  assert.equal(schedule.earlyExporterMasterSecret(transcriptHash).length, 32);
  const keys = trafficKeysFromSecret(secret);
  assert.equal(keys.key.length, 32);
  assert.equal(keys.iv.length, 12);
  assert.equal(finishedKeyFromSecret(secret).length, 32);
  const verifyData = finishedVerifyData(secret, transcriptHash);
  assert.ok(verifyFinished(secret, transcriptHash, verifyData));
  assert.ok(!verifyFinished(secret, sha256(utf8Encode("other")), verifyData));
  assert.equal(nextTrafficSecret(secret).length, 32);
  const pskBuilt = buildClientHello({
    random: new Uint8Array(32).fill(1),
    legacySessionId: new Uint8Array(0),
    serverName: "example.com",
    keyShares: [{ group: 29, keyExchange: generateX25519KeyPair("binder").publicKey }],
    pskIdentities: [{ identity: unhex("aabbccdd"), obfuscatedTicketAge: 123 }],
  });
  const binder = pskBinderValue(secret, pskBuilt.truncated);
  const fullMessage = pskBuilt.finalize([binder]);
  const parsed = parseClientHello(fullMessage);
  assert.deepEqual(parsed.truncatedForBinder, pskBuilt.truncated);
  assert.deepEqual(parsed.psk.binders[0], binder);
  assert.deepEqual(pskBinderValue(secret, parsed.truncatedForBinder), binder);
});

test("record layer protection fragmentation and reassembly", () => {
  const key = new Uint8Array(32).fill(6);
  const iv = new Uint8Array(12).fill(7);
  const writer = new AeadContext(key, iv);
  const reader = new AeadContext(key, iv);
  const record = protectRecord(writer, 23, utf8Encode("hello record"), 10);
  const split = splitRecords(record);
  assert.equal(split.length, 1);
  const opened = unprotectRecord(reader, split[0]);
  assert.equal(opened.innerType, 23);
  assert.equal(text(opened.content), "hello record");
  assert.equal(opened.paddingLength, 10);
  const header = parseRecordHeader(encodeRecordHeader(22, 4));
  assert.deepEqual(validateRecordHeader(header, false), header);
  assert.throws(() => validateRecordHeader({ type: 23, version: 0x0303, length: 99999 }, true), TlsError);
  assert.deepEqual(splitRecords(encodeHandshakeRecord(unhex("01000000")))[0].fragment, unhex("01000000"));
  assert.equal(splitRecords(encodeAlertRecord(2, 40))[0].header.type, 21);
  assert.equal(splitRecords(encodeChangeCipherSpecRecord())[0].fragment[0], 1);
  assert.equal(splitRecords(fatalAlertRecord(40))[0].header.type, 21);
  assert.equal(fragmentPlaintext(23, new Uint8Array(40000)).length, 3);
  const fragWriter = new AeadContext(key, iv);
  const fragReader = new AeadContext(key, iv);
  const fragments = fragmentProtected(fragWriter, 23, new Uint8Array(40000).fill(65));
  assert.equal(fragments.length, 3);
  let total = 0;
  for (const fragment of fragments) {
    total += unprotectRecord(fragReader, splitRecords(fragment)[0]).content.length;
  }
  assert.equal(total, 40000);
  const recordReader = new RecordReader();
  recordReader.push(record.subarray(0, 3));
  assert.ok(!recordReader.hasCompleteRecord());
  assert.equal(recordReader.nextRecord(), null);
  recordReader.push(record.subarray(3));
  assert.ok(recordReader.hasCompleteRecord());
  assert.equal(recordReader.drainRecords().length, 1);
  recordReader.ensureEmpty();
  recordReader.clear();
  assert.equal(recordReader.bufferedLength, 0);
  const reassembler = new HandshakeReassembler();
  const message = encodeHandshakeMessage(1, new Uint8Array(100).fill(1));
  assert.equal(reassembler.push(message.subarray(0, 50)).length, 0);
  assert.equal(reassembler.push(message.subarray(50)).length, 1);
  reassembler.ensureEmpty();
  reassembler.clear();
  const tampered = cloneBytes(record);
  tampered[tampered.length - 1] ^= 1;
  assert.throws(() => unprotectRecord(new AeadContext(key, iv), splitRecords(tampered)[0]), TlsError);
});

function makeEndpointPair(clientOptions = {}, serverOptions = {}) {
  const { ca, leaf, caSeed, leafSeed } = makeCaAndLeaf();
  const ticketStore = serverOptions.ticketStore || new Map();
  const server = new TlsServer({
    certificateChain: [leaf, ca],
    privateKey: leafSeed,
    keyType: "ed25519",
    alpn: ["h2", "http/1.1"],
    randomSource: "server-random",
    ticketStore,
    ...serverOptions,
  });
  const client = new TlsClient({
    serverName: "example.com",
    alpn: ["http/1.1", "h2"],
    trustedRoots: [ca],
    randomSource: "client-random",
    ...clientOptions,
  });
  return { client, server, ca, leaf, caSeed, leafSeed, ticketStore };
}

test("full tls handshake application data key update and close", () => {
  const { client, server } = makeEndpointPair();
  const result = runHandshake(client, server);
  assert.equal(result.alpn, "h2");
  assert.equal(result.pskAccepted, false);
  assert.equal(result.peerCertificates.length, 2);
  assert.ok(result.sessionTicket);
  assert.equal(client.state, "established");
  assert.equal(server.state, "established");
  assert.ok(describeEndpoint(client).includes("established"));
  const ping = server.receive(client.sendApplicationData(utf8Encode("ping")));
  assert.equal(text(ping.events[0].data), "ping");
  const pong = client.receive(server.sendApplicationData(utf8Encode("pong")));
  assert.equal(text(pong.events[0].data), "pong");
  const large = new Uint8Array(50000);
  for (let i = 0; i < large.length; i++) {
    large[i] = i % 251;
  }
  const largeEvents = server.receive(client.sendApplicationData(large)).events;
  assert.deepEqual(concatBytes(largeEvents.map((event) => event.data)), large);
  const keyUpdateResult = client.receive(server.sendKeyUpdate(true));
  assert.equal(keyUpdateResult.events[0].type, "key_update");
  const serverKeyUpdateResult = server.receive(keyUpdateResult.response);
  assert.equal(serverKeyUpdateResult.events[0].type, "key_update");
  assert.equal(text(server.receive(client.sendApplicationData(utf8Encode("after key update"))).events[0].data), "after key update");
  assert.equal(text(client.receive(server.sendApplicationData(utf8Encode("still works"))).events[0].data), "still works");
  const closeResult = server.receive(client.close());
  assert.equal(closeResult.events[0].type, "alert");
  assert.ok(server.receivedCloseNotify);
});

test("psk resumption accepts ticket and falls back when ticket is gone", () => {
  const first = makeEndpointPair();
  runHandshake(first.client, first.server);
  const ticket = first.client.sessionTicket;
  assert.ok(ticket);
  const resumed = makeEndpointPair({ pskSession: ticket }, { ticketStore: first.ticketStore });
  const resumedResult = runHandshake(resumed.client, resumed.server);
  assert.equal(resumedResult.pskAccepted, true);
  assert.equal(resumedResult.peerCertificates.length, 0);
  assert.equal(text(resumed.server.receive(resumed.client.sendApplicationData(utf8Encode("resumed data"))).events[0].data), "resumed data");
  const fallback = makeEndpointPair({ pskSession: ticket }, { ticketStore: new Map() });
  const fallbackResult = runHandshake(fallback.client, fallback.server);
  assert.equal(fallbackResult.pskAccepted, false);
  assert.equal(fallbackResult.peerCertificates.length, 2);
  const badTicket = { ...ticket, psk: new Uint8Array(32).fill(99) };
  const bad = makeEndpointPair({ pskSession: badTicket }, { ticketStore: first.ticketStore });
  assert.throws(() => runHandshake(bad.client, bad.server), TlsError);
});

test("hello retry request flow", () => {
  const { client, server } = makeEndpointPair({ offerKeyShare: false });
  const result = runHandshake(client, server);
  assert.equal(result.alpn, "h2");
  assert.equal(client.helloRetryCount, 1);
  assert.equal(text(server.receive(client.sendApplicationData(utf8Encode("after retry"))).events[0].data), "after retry");
});

test("p256 server handshake", () => {
  const p256 = generateP256KeyPair("tls-p256-server");
  const cert = createSelfSignedCertificate({
    keyType: "p256", privateKey: p256.privateKey,
    subjectName: [{ type: "CN", value: "p256.example" }],
    san: { dns: ["p256.example"] },
    extKeyUsage: [Oid.SERVER_AUTH],
  });
  const server = new TlsServer({
    certificateChain: [cert], privateKey: p256.privateKey, keyType: "p256",
    alpn: ["h2"], randomSource: "p256-server-random",
  });
  const client = new TlsClient({
    serverName: "p256.example", alpn: ["h2"], trustedRoots: [cert], randomSource: "p256-client-random",
  });
  const result = runHandshake(client, server);
  assert.equal(result.alpn, "h2");
  assert.equal(text(client.receive(server.sendApplicationData(utf8Encode("p256 pong"))).events[0].data), "p256 pong");
});

test("handshake rejects wrong hostname untrusted root alpn mismatch and tampering", () => {
  const wrongHost = makeEndpointPair({ serverName: "other.example" });
  assert.throws(() => runHandshake(wrongHost.client, wrongHost.server), TlsError);
  const otherCa = makeCaAndLeaf().ca;
  const untrustedSeed = deterministicRandom("untrusted-ca").bytes(32);
  const untrustedCa = createSelfSignedCertificate({
    keyType: "ed25519", privateKey: untrustedSeed, isCa: true,
    subjectName: [{ type: "CN", value: "Other CA" }],
  });
  assert.notDeepEqual(untrustedCa.der, otherCa.der);
  const untrusted = makeEndpointPair({ trustedRoots: [untrustedCa] });
  assert.throws(() => runHandshake(untrusted.client, untrusted.server), TlsError);
  const alpnMismatch = makeEndpointPair({ alpn: ["spdy/3"] });
  assert.throws(() => runHandshake(alpnMismatch.client, alpnMismatch.server), TlsError);
  const tamperedPair = makeEndpointPair();
  const clientFlight = tamperedPair.client.start();
  const serverFlight = tamperedPair.server.acceptClientHello(clientFlight).response;
  const tamperedFlight = cloneBytes(serverFlight);
  tamperedFlight[tamperedFlight.length - 5] ^= 1;
  assert.throws(() => tamperedPair.client.processServerFlight(tamperedFlight), TlsError);
  const alertPair = makeEndpointPair();
  alertPair.client.start();
  assert.throws(() => alertPair.client.processServerFlight(encodeAlertRecord(2, 40)), TlsError);
});

test("fuzz handshake asn1 and record parsers only throw tls errors", () => {
  const { client } = makeEndpointPair();
  const clientHelloRecord = client.start();
  const clientHelloMessage = splitRecords(clientHelloRecord)[0].fragment;
  const rng = deterministicRandom("fuzz-seed");
  let parsed = 0;
  let rejected = 0;
  for (let i = 0; i < 600; i++) {
    const mutated = cloneBytes(clientHelloMessage);
    const mutations = 1 + rng.integerBelow(8);
    for (let j = 0; j < mutations; j++) {
      const position = rng.integerBelow(mutated.length);
      mutated[position] ^= 1 << rng.integerBelow(8);
    }
    const candidate = rng.integerBelow(4) === 0
      ? mutated.subarray(0, rng.integerBelow(mutated.length + 1))
      : mutated;
    try {
      parseClientHello(candidate);
      parsed++;
    } catch (error) {
      assert.ok(error instanceof TlsError, `unexpected error type ${error}`);
      rejected++;
    }
  }
  assert.ok(rejected > 100);
  for (let i = 0; i < 300; i++) {
    const garbage = rng.bytes(rng.integerBelow(200));
    for (const parser of [parseClientHello, parseServerHello, parseCertificate, parseAsn1, splitRecords]) {
      try {
        parser(garbage);
      } catch (error) {
        assert.ok(error instanceof TlsError, `unexpected fuzz error ${error}`);
      }
    }
  }
  const { leaf } = makeCaAndLeaf();
  for (let i = 0; i < 200; i++) {
    const mutated = cloneBytes(leaf.der);
    for (let j = 0; j < 4; j++) {
      mutated[rng.integerBelow(mutated.length)] ^= 1 << rng.integerBelow(8);
    }
    try {
      parseCertificate(mutated);
    } catch (error) {
      assert.ok(error instanceof TlsError, `unexpected cert fuzz error ${error}`);
    }
  }
});
