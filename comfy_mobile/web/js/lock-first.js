// 在页面画出来之前先盖住，免得解锁前闪一下内容
try { if (localStorage.getItem("lock")) document.documentElement.classList.add("locked"); } catch { /* 没有存储就没有锁 */ }
