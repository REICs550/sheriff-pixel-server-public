// EIP-712 entry vouchers for SheriffArcadeV5.enter() (served by POST /voucher).
// The voucher key is a DEDICATED key (VOUCHER_KEY_FILE), separate from the resolver hot wallet, so a leak of either one alone can't
// both admit and pay an attacker. The server only signs after its own eligibility checks (region, 18+ confirmation, terms version,
// daily entry limits, self-exclusion); the contract re-checks the flags, the region blocklist, expiry (<= 1 h) and the per-player nonce.
const fs = require('fs'); const { ethers } = require('ethers');
const TYPES = { Entry: [{ name: 'player', type: 'address' }, { name: 'tier', type: 'uint8' }, { name: 'flags', type: 'uint8' }, { name: 'region', type: 'bytes8' }, { name: 'expiry', type: 'uint64' }, { name: 'nonce', type: 'uint64' }] };
const FLAG_ELIGIBLE = 1, FLAG_AGE_OK = 2;
const region8 = s => ethers.zeroPadBytes(ethers.toUtf8Bytes(String(s || 'XX').slice(0, 8)), 8);
function createVoucherSigner({ keyFile = process.env.VOUCHER_KEY_FILE, privateKey, contract, arcadeAddress, nonceOf, chainId, ttlSec = 600, now = () => Math.floor(Date.now() / 1000) }) {
  nonceOf ||= p => contract.voucherNonce(p); arcadeAddress ||= contract.target;
  let pk = privateKey;
  if (!pk && !keyFile && process.env.VOUCHER_SIGNER_PRIVATE_KEY) pk = require('./network').roleKey('voucher').privateKey; // cloud: env var
  if (!pk) {
    if (!keyFile || !fs.existsSync(keyFile)) throw new Error('missing voucher key file');
    pk = JSON.parse(fs.readFileSync(keyFile, 'utf8')).privateKey;
  }
  const wallet = new ethers.Wallet(pk); // never logged
  const domain = { name: 'SheriffArcade', version: '5', chainId: Number(chainId), verifyingContract: arcadeAddress };
  return {
    address: wallet.address,
    /** eligibility = result of the existing /eligibility checks; returns the 5 extra enter() args. */
    async issue({ player, tier, eligibility, ageConfirmed, termsVersion, expectedTermsVersion }) {
      if (!ethers.isAddress(player)) throw Object.assign(new Error('bad_address'), { code: 'bad_address' });
      if (!eligibility?.ok) throw Object.assign(new Error(eligibility?.reason || 'not_eligible'), { code: eligibility?.reason || 'not_eligible' });
      if (ageConfirmed !== true || termsVersion !== expectedTermsVersion) throw Object.assign(new Error('terms_required'), { code: 'terms_required' });
      const nonce = BigInt(await nonceOf(player)); const expiry = now() + ttlSec; const flags = FLAG_ELIGIBLE | FLAG_AGE_OK;
      const region = region8(eligibility.region);
      const sig = await wallet.signTypedData(domain, TYPES, { player, tier, flags, region, expiry, nonce });
      return { player: ethers.getAddress(player), tier, flags, region, expiry, nonce: nonce.toString(), sig, arcade: arcadeAddress, chainId: Number(chainId) };
    },
  };
}
module.exports = { createVoucherSigner, TYPES, FLAG_ELIGIBLE, FLAG_AGE_OK, region8 };
