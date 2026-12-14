// SPDX-License-Identifier: GPL-3.0-or-later
// Verify with the public key shipped in the app. No signing key or Keychain access.
import Foundation
import CryptoKit

let args = CommandLine.arguments
guard args.count == 4, let raw = Data(base64Encoded: args[1]),
      let signature = Data(base64Encoded: args[2]),
      let key = try? Curve25519.Signing.PublicKey(rawRepresentation: raw),
      let archive = try? Data(contentsOf: URL(fileURLWithPath: args[3]), options: .mappedIfSafe),
      key.isValidSignature(signature, for: archive)
else { FileHandle.standardError.write(Data("Invalid Sparkle archive signature or unreadable file\n".utf8)); exit(1) }
