import { BlockList } from 'node:net';
import { networkInterfaces } from 'node:os';

export function privateIpv4(address) {
  return /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(address);
}

export function selectLanInterface(requestedHost) {
  const interfaces = Object.values(networkInterfaces()).flat()
    .filter((entry) => !entry.internal && entry.family === 'IPv4' && entry.cidr && privateIpv4(entry.address));
  const selected = requestedHost ? interfaces.find(({ address }) => address === requestedHost) :
    interfaces.length === 1 ? interfaces[0] : null;
  if (!selected) {
    const choices = [...new Set(interfaces.map(({ address }) => address))];
    throw new Error(choices.length ? `حدد عنوان الشبكة بخيار --host. العناوين المتاحة ${choices.join('، ')}` :
      'لا يوجد عنوان IPv4 خاص. صِل الجهاز بالشبكة المحلية أولًا.');
  }
  const subnet = new BlockList();
  const [, prefix] = selected.cidr.split('/');
  subnet.addSubnet(selected.address, Number(prefix));
  return { host: selected.address, subnet };
}
