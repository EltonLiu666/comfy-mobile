"""给手机页做一张 https 证书。由 setup_https.bat 调用，只用 Python 自带的东西。

会现做一个小根证书，再用它签这台电脑的证书。根证书的私钥只在内存里，签完就丢，
而且限定了只能用在这台电脑的名字和局域网地址上，所以手机信任它，别的网站也不受影响。
"""
import base64
import hashlib
import os
import re
import secrets
import socket
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # 安装文件夹，scripts 的上一层
OUT = os.path.join(ROOT, "ComfyUI_windows_portable", "ComfyUI", "custom_nodes", "comfy_mobile", "https")
DAYS = 820  # iPhone 不认超过 825 天的

# ---------- P-256 签名 ----------

P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff
N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551
G = (0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296,
     0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5)


def _add_points(a, b):
    if a is None or b is None:
        return a or b
    if a[0] == b[0]:
        if (a[1] + b[1]) % P == 0:
            return None
        k = (3 * a[0] * a[0] - 3) * pow(2 * a[1], -1, P)
    else:
        k = (b[1] - a[1]) * pow(b[0] - a[0], -1, P)
    x = (k * k - a[0] - b[0]) % P
    return x, (k * (a[0] - x) - a[1]) % P


def _multiply_point(k, point):
    out = None
    while k:
        if k & 1:
            out = _add_points(out, point)
        point, k = _add_points(point, point), k >> 1
    return out


def create_key():
    d = secrets.randbelow(N - 1) + 1
    x, y = _multiply_point(d, G)
    return d, b"\x04" + x.to_bytes(32, "big") + y.to_bytes(32, "big")


def _sign(d, data):
    z = int.from_bytes(hashlib.sha256(data).digest(), "big")
    while True:
        k = secrets.randbelow(N - 1) + 1
        r = _multiply_point(k, G)[0] % N
        s = pow(k, -1, N) * (z + r * d) % N
        if r and s:
            return der_sequence(der_integer(r), der_integer(s))


# ---------- 证书的编码 ----------

def der_value(tag, body):
    size = len(body)
    head = bytes([size]) if size < 128 else bytes([128 + (size.bit_length() + 7) // 8]) + size.to_bytes((size.bit_length() + 7) // 8, "big")
    return bytes([tag]) + head + body


def der_sequence(*parts):
    return der_value(0x30, b"".join(parts))


def der_integer(n):
    return der_value(0x02, n.to_bytes(n.bit_length() // 8 + 1, "big"))


def der_oid(text):
    a, b, *rest = map(int, text.split("."))
    out = [a * 40 + b]
    for n in rest:
        part = [n & 127]
        while n := n >> 7:
            part.insert(0, 128 | n & 127)
        out += part
    return der_value(0x06, bytes(out))


def der_bits(data, unused=0):
    return der_value(0x03, bytes([unused]) + data)


def extension(kind, body, critical=False):
    return der_sequence(der_oid(kind), der_value(0x01, b"\xff") if critical else b"", der_value(0x04, body))


def common_name(text):
    return der_sequence(der_value(0x31, der_sequence(der_oid("2.5.4.3"), der_value(0x0c, text.encode()))))


def der_time(t):
    return der_value(0x17, time.strftime("%y%m%d%H%M%SZ", time.gmtime(t)).encode())


ECDSA = der_sequence(der_oid("1.2.840.10045.4.3.2"))
CURVE = der_oid("1.2.840.10045.3.1.7")


def certificate(subject, public, issuer, issuer_key, days, extensions):
    now = time.time()
    body = der_sequence(
        der_value(0xa0, der_integer(2)), der_integer(secrets.randbits(120) | 1 << 119), ECDSA, common_name(issuer),
        der_sequence(der_time(now - 86400), der_time(now + days * 86400)), common_name(subject),
        der_sequence(der_sequence(der_oid("1.2.840.10045.2.1"), CURVE), der_bits(public)),
        der_value(0xa3, der_sequence(*extensions)))
    return der_sequence(body, ECDSA, der_bits(_sign(issuer_key, body)))


def pem(kind, der):
    text = base64.encodebytes(der).decode().replace("\n", "")
    return f"-----BEGIN {kind}-----\n" + "\n".join(re.findall(".{1,64}", text)) + f"\n-----END {kind}-----\n"


def create_certificates(host, networks):
    """host 可以是空的；networks 是 192.168.1 这样的前三段。返回 ca.crt、cert.pem、key.pem 的内容。"""
    names = [f"{host}.local", host] if host else []
    title = f"ComfyUI on {host or 'this PC'}"
    ca_key, ca_pub = create_key()
    key, pub = create_key()
    ca_id, my_id = hashlib.sha1(ca_pub).digest(), hashlib.sha1(pub).digest()
    ip = lambda text: bytes(map(int, text.split(".")))
    allowed = [der_value(0x82, n.encode()) for n in names] + [
        der_value(0x87, ip(a) + ip(m)) for a, m in (("192.168.0.0", "255.255.0.0"), ("10.0.0.0", "255.0.0.0"), ("172.16.0.0", "255.240.0.0"))]
    ca = certificate(title, ca_pub, title, ca_key, DAYS, [
        extension("2.5.29.19", der_sequence(der_value(0x01, b"\xff"), der_integer(0)), True),       # 是根证书，下面不能再有下级
        extension("2.5.29.15", der_bits(b"\x04", 2), True),                       # 只能用来签证书
        extension("2.5.29.14", der_value(0x04, ca_id)),
        extension("2.5.29.30", der_sequence(der_value(0xa0, b"".join(der_sequence(a) for a in allowed))), True),
    ])
    sans = [der_value(0x82, n.encode()) for n in names] + [der_value(0x87, ip(f"{net}.{i}")) for net in networks for i in range(1, 255)]
    cert = certificate(names[0] if names else title + " (LAN)", pub, title, ca_key, DAYS - 1, [
        extension("2.5.29.19", der_sequence(), True),
        extension("2.5.29.15", der_bits(b"\x80", 7), True),
        extension("2.5.29.37", der_sequence(der_oid("1.3.6.1.5.5.7.3.1"))),
        extension("2.5.29.14", der_value(0x04, my_id)),
        extension("2.5.29.35", der_sequence(der_value(0x80, ca_id))),
        extension("2.5.29.17", der_sequence(*sans)),
    ])
    private = der_sequence(der_integer(1), der_value(0x04, key.to_bytes(32, "big")), der_value(0xa0, CURVE), der_value(0xa1, der_bits(pub)))
    return ca, pem("CERTIFICATE", cert), pem("EC PRIVATE KEY", private)


# ---------- 这台电脑 ----------

def get_local_ip():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1", 9))  # 不会真的发东西，只是看看会走哪个网卡
            return s.getsockname()[0]
        except OSError:
            return ""


def is_private(ip):
    a, b = (int(n) for n in ip.split(".")[:2]) if ip else (0, 0)
    return a == 10 or (a, b) == (192, 168) or (a == 172 and 16 <= b < 32)


def main():
    if not os.path.isdir(os.path.dirname(OUT)):
        print("未找到 comfy_mobile。请将 scripts 文件夹与 ComfyUI_windows_portable 文件夹放在一起。")
        return 1
    if os.path.isfile(os.path.join(OUT, "cert.pem")) and "--yes" not in sys.argv:
        print("证书已存在。重新生成后，需要在手机上删除旧证书并重新安装。")
        if input("是否重新生成？[y/n]：").strip().lower() != "y":
            print("已取消，未做更改。")
            return 0
    host = socket.gethostname().lower()
    if not re.fullmatch(r"[a-z0-9]([a-z0-9-]*[a-z0-9])?", host):
        host = ""
    ip = get_local_ip()
    networks = list(dict.fromkeys(([ip.rsplit(".", 1)[0]] if is_private(ip) else []) + ["192.168.0", "192.168.1", "10.0.0"]))
    ca, cert, key = create_certificates(host, networks)
    os.makedirs(OUT, exist_ok=True)
    for file, data in (("ca.crt", ca), ("cert.pem", cert.encode()), ("key.pem", key.encode())):
        with open(os.path.join(OUT, file), "wb") as f:
            f.write(data)
    at = ip if is_private(ip) else "电脑的IP地址"
    print("证书已生成。\n")
    print("1. 关闭 ComfyUI 窗口，然后重新启动。")
    print("2. 在手机上打开以下地址，下载并安装证书（iPhone 请使用 Safari）：\n")
    print(f"    http://{at}:8188/m/ca.crt\n")
    print(f"   证书名称：ComfyUI on {host or 'this PC'}\n")
    print("3. 安装并信任证书后，请使用以下地址：\n")
    print(f"    https://{host + '.local' if host else at}:8443/m\n")
    if host and is_private(ip):
        print(f"   如果无法打开，请改用 https://{ip}:8443/m\n")
    print("手机上的详细步骤，请参阅 README 中的“安装 https”。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
