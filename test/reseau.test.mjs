import test from 'node:test';
import assert from 'node:assert/strict';
import { adressePrivee } from '../reseau.mjs';

test('adresses du réseau local refusées, adresses publiques acceptées', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.16.0.1', '172.31.255.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '224.0.0.1'])
    assert.equal(adressePrivee(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '193.0.0.1', '2606:4700::1111', '::ffff:8.8.8.8'])
    assert.equal(adressePrivee(ip), false, ip);
});
