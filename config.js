// Налаштування проєкту.
// firebaseConfig — не секретний: він і так видимий у коді будь-якого сайту на Firebase.
// Дані захищають правила Firestore (файл firestore.rules).
export const firebaseConfig = {
  apiKey: "AIzaSyDy10ar-f1Zkq07wcwJ39ANs-hEsCwFZXk",
  authDomain: "kino-u-vdvoh.firebaseapp.com",
  projectId: "kino-u-vdvoh",
  storageBucket: "kino-u-vdvoh.firebasestorage.app",
  messagingSenderId: "1063567086385",
  appId: "1:1063567086385:web:47889589c5dc84b90d9610"
};

// Встав сюди свій TMDB "API Read Access Token" (довгий, починається з eyJ...).
export const TMDB_TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiIxODE0OTc4NThiZGQwODk1YjllYzMzZDY4MDc4YjI3ZiIsIm5iZiI6MTc5NjcyNTc5Ny40NDUsInN1YiI6IjZiMTdkYzI1ZTU4ZWExNjEyOTE3NDI1YyIsInNjb3BlcyI6WyJhcGlfcmVhZCJdLCJ2ZXJzaW9uIjoxfQ.2oc7tK8QuD9H3CbOqSilq-Bssu7z8ETfXyLvjyByRtk";
