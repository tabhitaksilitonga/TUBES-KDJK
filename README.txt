PEERLINK WEB (Flask + HTTP P2P)
================================
Chat peer-to-peer: tiap laptop = server + client. Tanpa server pusat.

CARA JALAN
1. Buka terminal di folder yang berisi app.py.
2. Install (sekali saja):
      pip install -r requirements.txt
   (atau pakai venv: .\.venv\Scripts\python.exe -m pip install -r requirements.txt)
3. Jalankan:
      python app.py                -> port 3000, nama "Peer3000"
      python app.py 3000 Fadila    -> port 3000, nama Fadila
   Bisa juga lewat environment variable PEERLINK_PORT dan PEERLINK_NAME.
4. Buka http://localhost:3000

CARA PAKAI
- Alamat kamu (IP:port) tampil di sidebar. Klik untuk menyalin, kasih ke teman.
- Add New Peer: masukkan IP:port teman, mis. 192.168.1.10:3000
- Item "Grup (semua peer)": pesan sampai ke semua peer dan diteruskan.
- Klik nama peer untuk chat pribadi. Tombol 📎 untuk kirim file (maks 8 MB).
- Riwayat chat dan daftar peer tersimpan di file peerlink_<port>.db
  (file yang diterima ada di folder received_files/).

DEMO (sesuai slide)
1. Laptop A, B, C satu hotspot/WiFi. Masing-masing: python app.py 3000 <nama>
2. Cek IP masing-masing (ipconfig / ip a), lihat juga di sidebar.
3. A menambahkan IP:port B, lalu kirim pesan.
4. A menambahkan C. B dan C otomatis saling kenal (peer discovery).
   Pesan grup sampai ke semua.
5. Matikan node A: B dan C tetap bisa chat.

Satu laptop untuk uji coba 2-3 node: pakai port berbeda,
  python app.py 3000 A     python app.py 3001 B     python app.py 3002 C
lalu tambah peer dengan 127.0.0.1:3001 dst.

CATATAN
- Windows Firewall: izinkan Python / port yang dipakai, kalau tidak laptop lain tidak bisa konek.
- Browser hanyalah tampilan untuk node di laptop itu sendiri. Halaman dan /api/*
  hanya bisa dipakai dari laptop pemilik node (bukan dari laptop lain).

ENDPOINT ANTAR PEER
POST /hello    {id, nama, port, peers:[...]}  -> kenalan + tukar daftar peer
POST /message  {id, dari, isi, waktu, ...}    -> terima pesan (ID unik, anti dobel)
